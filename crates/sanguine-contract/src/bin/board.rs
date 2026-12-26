use std::{net::SocketAddr, path::PathBuf, sync::Arc, time::Duration};
use anyhow::{anyhow, bail, ensure, Result};
use sha2::{Digest, Sha256};
use ed25519_dalek::{Signer, SigningKey};
use freenet_stdlib::{client_api::{ClientRequest, ContractRequest, ContractResponse, HostResponse, WebApi}, prelude::*};
use sanguine_contract::{BoardState, Event, Kind, Params, Slot, MAX_WIRE_BYTES};

const WAIT: Duration = Duration::from_secs(90);
fn container(wasm: &[u8], p: &Params) -> Result<ContractContainer> {
    ensure!(wasm.starts_with(b"\0asm"), "raw wasm required");
    p.validate().map_err(|e| anyhow!("{e}"))?;
    Ok(ContractWasmAPIVersion::V1(
        WrappedContract::new(Arc::new(ContractCode::from(wasm.to_vec())),
                             Parameters::from(serde_json::to_vec(p)?))
    ).into())
}
async fn connect(url: &str) -> Result<WebApi> {
    let (s,_) = tokio::time::timeout(WAIT,tokio_tungstenite::connect_async(url)).await??;
    Ok(WebApi::start(s))
}
async fn recv(c: &mut WebApi) -> Result<ContractResponse> {
    tokio::time::timeout(WAIT, async {
        loop {
            match c.recv().await.map_err(|e| anyhow!("{e}"))? {
                HostResponse::ContractResponse(r) => match r {
                    ContractResponse::UpdateNotification { .. } => continue,
                    _ => return Ok(r),
                },
                _ => continue,
            }
        }
    }).await?
}
async fn put(c: &mut WebApi, k: ContractContainer) -> Result<()> {
    let key = k.key();
    c.send(ClientRequest::ContractOp(ContractRequest::Put {
        contract:k, state:WrappedState::new(serde_json::to_vec(&BoardState::default())?),
        related_contracts:RelatedContracts::new(), subscribe:false, blocking_subscribe:false,
    })).await.map_err(|e| anyhow!("{e}"))?;
    match recv(c).await? {
        ContractResponse::PutResponse {key:k} if k==key => Ok(()),
        _ => bail!("unexpected put response")
    }
}
async fn read(c: &mut WebApi, key: ContractKey, p: &Params) -> Result<BoardState> {
    c.send(ClientRequest::ContractOp(ContractRequest::Get {
        key:*key.id(), return_contract_code:false, subscribe:false, blocking_subscribe:false
    })).await.map_err(|e| anyhow!("{e}"))?;
    match recv(c).await? {
        ContractResponse::GetResponse {key:k,state,..} if k==key => {
            ensure!(state.len()<=MAX_WIRE_BYTES, "wire cap");
            let s: BoardState=serde_json::from_slice(&state)?;
            s.validate(p).map_err(|e|anyhow!("{e}"))?;
            Ok(s)
        },
        _=>bail!("unexpected get response")
    }
}
async fn submit(c: &mut WebApi, key: ContractKey, e: Event) -> Result<()> {
    c.send(ClientRequest::ContractOp(ContractRequest::Update{
        key,data:UpdateData::Delta(StateDelta::from(
            serde_json::to_vec(&BoardState{events:vec![e]})?))
    })).await.map_err(|e|anyhow!("{e}"))?;
    match recv(c).await? {
        ContractResponse::UpdateResponse{key:k,..} if k==key=>Ok(()),
        _=>bail!("unexpected update response")
    }
}
async fn expect_reject(c:&mut WebApi,key: ContractKey,e:Event)->Result<()>{
    c.send(ClientRequest::ContractOp(ContractRequest::Update{
        key,data:UpdateData::Delta(StateDelta::from(serde_json::to_vec(&BoardState{events:vec![e]})?))
    })).await.map_err(|e|anyhow!("send failed rather than rejection: {e}"))?;
    tokio::time::timeout(WAIT,async{
        loop {
            match c.recv().await {
                Err(e) => { println!("Host rejected invalid operation: {e}"); return Ok(()); }
                Ok(HostResponse::ContractResponse(ContractResponse::UpdateNotification{..})) => continue,
                Ok(_) => bail!("operation was not rejected by host")
            }
        }
    }).await?
}
async fn wait_state(url:&str,key:ContractKey,p:&Params,predicate: impl Fn(&BoardState)->bool)->Result<BoardState>{
    let deadline=tokio::time::Instant::now()+WAIT;
    loop {
        if tokio::time::Instant::now()>deadline {bail!("state did not converge");}
        let attempt=tokio::time::timeout(Duration::from_secs(5),async{
            let mut c=connect(url).await?;
            read(&mut c,key,p).await
        }).await;
        if let Ok(Ok(s))=attempt {if predicate(&s){return Ok(s);}}
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}
fn signed(p:&Params,k:&SigningKey,seq:u16,text:&str,target:Option<Slot>)->Result<Event>{
    let mut e=Event{author:k.verifying_key().to_bytes(),seq,kind:if target.is_some(){Kind::Tombstone}else{Kind::Post},text:text.into(),target,signature:vec![]};
    e.signature=k.sign(&e.signing_bytes(p).map_err(|e|anyhow!("{e}"))?).to_bytes().to_vec();
    Ok(e)
}
fn fixture() -> (Params,SigningKey,SigningKey) {
    let a=SigningKey::from_bytes(&[11;32]); let b=SigningKey::from_bytes(&[22;32]);
    let mut writers=vec![a.verifying_key().to_bytes(),b.verifying_key().to_bytes()];writers.sort();
    (Params{room_id:[7;32],moderator:a.verifying_key().to_bytes(),writers},a,b)
}
async fn proof(wasm_path:PathBuf, a_addr:SocketAddr, b_addr:SocketAddr, params_path:PathBuf)->Result<()> {
    ensure!(a_addr.ip().is_loopback() && b_addr.ip().is_loopback() && a_addr!=b_addr,"distinct loopback peers required");
    let wasm=std::fs::read(&wasm_path)?;
    let (p,a,b)=fixture();
    std::fs::write(&params_path,serde_json::to_vec(&p)?)?;
    let u=format!("ws://{a_addr}/v1/contract/command?encodingProtocol=native");
    let v=format!("ws://{b_addr}/v1/contract/command?encodingProtocol=native");
    let k=container(&wasm,&p)?;let key=k.key();
    let mut c=connect(&u).await?;
    put(&mut c,k).await?;
    let first=signed(&p,&a,0,"first peer",None)?;
    submit(&mut c,key,first.clone()).await?;
    wait_state(&v,key,&p,|s|s.events.contains(&first)).await?;
    let second=signed(&p,&b,1,"second peer",None)?;
    let mut d=connect(&v).await?;
    submit(&mut d,key,second.clone()).await?;
    let left=wait_state(&u,key,&p,|s|s.events.contains(&first)&&s.events.contains(&second)).await?;
    let right=wait_state(&v,key,&p,|s|s==&left).await?;
    ensure!(left==right,"divergent state");
    let outsider=SigningKey::from_bytes(&[99;32]);
    let reject=signed(&p,&outsider,1,"forged",None)?;
    let mut econn=connect(&v).await?;
    expect_reject(&mut econn,key,reject).await?;
    wait_state(&v,key,&p,|s|s==&right).await?;
    let mut tampered=first.clone();tampered.text="tampered".into();
    let mut econn=connect(&u).await?;
    expect_reject(&mut econn,key,tampered).await?;
    wait_state(&u,key,&p,|s|s==&left).await?;
    let tomb=signed(&p,&a,1,"",Some(Slot{author:b.verifying_key().to_bytes(),seq:1}))?;
    let mut c=connect(&u).await?;
    submit(&mut c,key,tomb.clone()).await?;
    wait_state(&v,key,&p,|s|s.events.contains(&tomb)&&s.visible_posts().len()==1).await?;
    let mut d=connect(&v).await?;
    // Replay must produce no new visible post; a host may report a no-op or reject it.
    let _=submit(&mut d,key,second).await;
    let s=wait_state(&u,key,&p,|s|s.events.contains(&tomb)&&s.events.len()==3&&s.visible_posts().len()==1).await?;
    wait_state(&v,key,&p,|v|v==&s).await?;
    // New WebSocket client, not a node restart. Node restart / outage is a distinct gate.
    let mut fresh=connect(&v).await?;
    ensure!(read(&mut fresh,key,&p).await?==s,"fresh client read failed");
    let next_a=signed(&p,&a,3,"concurrent A",None)?;
    let next_b=signed(&p,&b,4,"concurrent B",None)?;
    let mut ca=connect(&u).await?;
    let mut cb=connect(&v).await?;
    let (ar,br)=tokio::join!(submit(&mut ca,key,next_a.clone()),submit(&mut cb,key,next_b.clone()));
    ar?; br?;
    let converged=wait_state(&u,key,&p,|s|s.events.contains(&next_a)&&s.events.contains(&next_b)&&s.events.len()==5).await?;
    wait_state(&v,key,&p,|s|s==&converged).await?;
    println!("PASS: simultaneous independent writers converged");
    let status=std::process::Command::new("node").arg("web/live-check.mjs").arg(std::env::current_exe()?).arg(b_addr.to_string()).arg(std::fs::canonicalize(&wasm_path)?).arg(params_path).arg("first peer").status()?;
    ensure!(status.success(),"actual browser HTTP bridge check failed");
    println!("PASS: two distinct Freenet processes, signed cross-node updates, convergence, invalid submissions rejected, replay/tombstone, fresh-client reconnect; node restart not tested");
    Ok(())
}
fn hex(k:&[u8])->String { k.iter().map(|b|format!("{b:02x}")).collect() }
#[tokio::main]
async fn main()->Result<()> {
    let a:Vec<String>=std::env::args().collect();
    match a.get(1).map(String::as_str){
        Some("proof") if a.len()==6=>proof(PathBuf::from(&a[2]),a[3].parse()?,a[4].parse()?,PathBuf::from(&a[5])).await,
        Some(op @ ("read"|"status"|"submit"|"digest"|"params"|"init")) if a.len()==5=>{
            let addr:SocketAddr=a[2].parse()?;
            ensure!(addr.ip().is_loopback(),"only loopback node API");
            let wasm=std::fs::read(&a[3])?;
            let p:Params=serde_json::from_slice(&std::fs::read(&a[4])?)?;
            let contract=container(&wasm,&p)?;
            let k=contract.key();
            let mut c=connect(&format!("ws://{addr}/v1/contract/command?encodingProtocol=native")).await?;
            if op=="init" {
                put(&mut c,contract).await?;
                println!("{{\"initialized\":true}}");
            } else if op=="submit" {
                use std::io::Read;
                let mut bytes=Vec::new();
                std::io::stdin().take((MAX_WIRE_BYTES+1) as u64).read_to_end(&mut bytes)?;
                ensure!(bytes.len()<=MAX_WIRE_BYTES,"input cap");
                let e:Event=serde_json::from_slice(&bytes)?;
                e.verify(&p).map_err(|e|anyhow!("{e}"))?;
                ensure!(e.kind==Kind::Post,"gateway only accepts posts");
                let id=format!("{}:{}",hex(&e.author),e.seq);
                let state=read(&mut c,k,&p).await?;
                ensure!(!state.events.iter().any(|old|old.kind==Kind::Tombstone&&old.target.as_ref().is_some_and(|t|t.author==e.author&&t.seq==e.seq)),"slot already moderated");
                let previous=state.events.iter().find(|old|old.kind==e.kind&&old.author==e.author&&old.seq==e.seq);
                if let Some(old)=previous { ensure!(old==&e,"slot already occupied by different signed event"); }
                else { submit(&mut c,k,e.clone()).await?; }
                let verified=read(&mut c,k,&p).await?;
                ensure!(verified.events.contains(&e),"signed post not retained");
                println!("{}",serde_json::json!({"accepted":true,"id":id}));
            } else {
                let s=read(&mut c,k,&p).await?;
                if op=="status"{println!("{{\"connected\":true}}");}
                else if op=="params" {
                    let mut slots=serde_json::Map::new();
                    for author in &p.writers {
                        let available=(0..sanguine_contract::SLOTS).find(|seq|!s.events.iter().any(|e|
                            (e.kind==Kind::Post&&e.author==*author&&e.seq==*seq) ||
                            (e.kind==Kind::Tombstone&&e.target.as_ref().is_some_and(|t|t.author==*author&&t.seq==*seq))));
                        slots.insert(hex(author),serde_json::json!(available));
                    }
                    println!("{}",serde_json::json!({"room_id":p.room_id,"moderator":p.moderator,"writers":p.writers,"next_slots":slots}));
                }
                else if op=="digest"{println!("{}",serde_json::json!({"sha256":hex(&Sha256::digest(serde_json::to_vec(&s)?))}));}
                else{
                    let posts=s.visible_posts().iter().map(|e|serde_json::json!({
                        "id":format!("{}:{}",hex(&e.author),e.seq),
                        "author":hex(&e.author),"text":e.text
                    })).collect::<Vec<_>>();
                    println!("{}",serde_json::json!({"posts":posts}));
                }
            };Ok(())
        },
        _=>bail!("usage: sanguine-board-cli proof <wasm> <loopback-a:port> <loopback-b:port> <params-output> | read/status/submit/digest/params/init <loopback-address:port> <wasm> <params.json>")
    }
}
