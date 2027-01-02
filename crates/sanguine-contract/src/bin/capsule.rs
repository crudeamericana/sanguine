//! Operator-only loopback capsule proof client. Never shipped or invoked by UI.
use std::{net::SocketAddr,io::{Read,Write},path::Path,fs::File,sync::Arc,time::Duration};
use anyhow::{anyhow,bail,ensure,Result};
use freenet_stdlib::{client_api::{ClientRequest,ContractRequest,ContractResponse,HostResponse,WebApi,ErrorKind,RequestError},prelude::*};
#[cfg(not(feature="encrypted-capsule-core"))]
use sanguine_contract::capsule::{CapsuleParams,MAX_CAPSULE,MAX_PARAM,EMPTY};
#[cfg(feature="encrypted-capsule-core")]
use sanguine_contract::encrypted_capsule::{CapsuleParams,MAX_CAPSULE,MAX_PARAM,EMPTY};
const WAIT:Duration=Duration::from_secs(30);
fn bounded(path:&Path,cap:usize)->Result<Vec<u8>>{
    ensure!(path.is_absolute()&&path.canonicalize()?==path,"canonical operator path required");
    let file=File::open(path)?;let info=file.metadata()?;ensure!(info.is_file()&&info.len()<=cap as u64,"file cap");
    let mut bytes=Vec::new();file.take((cap+1) as u64).read_to_end(&mut bytes)?;ensure!(bytes.len()<=cap,"file cap");Ok(bytes)
}
fn input()->Result<Vec<u8>>{let mut bytes=Vec::new();std::io::stdin().take((MAX_CAPSULE+1) as u64).read_to_end(&mut bytes)?;ensure!(!bytes.is_empty()&&bytes.len()<=MAX_CAPSULE,"capsule input bounds");Ok(bytes)}
fn container(wasm:&[u8],params:&CapsuleParams)->Result<ContractContainer>{
    ensure!(wasm.starts_with(b"\0asm"),"raw reviewed wasm required");params.validate().map_err(|e|anyhow!("{e}"))?;
    Ok(ContractWasmAPIVersion::V1(WrappedContract::new(Arc::new(ContractCode::from(wasm.to_vec())),Parameters::from(serde_json::to_vec(params)?))).into())
}
async fn connect(addr:SocketAddr)->Result<WebApi>{
    ensure!(addr.ip().is_loopback(),"only loopback node API");let url=format!("ws://{addr}/v1/contract/command?encodingProtocol=native");let (s,_)=tokio::time::timeout(WAIT,tokio_tungstenite::connect_async(url)).await??;Ok(WebApi::start(s))
}
async fn send(c:&mut WebApi,req:ContractRequest<'static>)->Result<()>{tokio::time::timeout(WAIT,c.send(ClientRequest::ContractOp(req))).await?.map_err(|e|anyhow!("{e}"))}
async fn response(c:&mut WebApi)->Result<ContractResponse>{
    tokio::time::timeout(WAIT,async{loop{match c.recv().await.map_err(|e|anyhow!("{e}"))?{HostResponse::ContractResponse(ContractResponse::UpdateNotification{..})=>continue,HostResponse::ContractResponse(r)=>return Ok(r),_=>bail!("unexpected host response")}}}).await?
}
async fn read_state(c:&mut WebApi,key:ContractKey,p:&CapsuleParams)->Result<Vec<u8>>{
    send(c,ContractRequest::Get{key:*key.id(),return_contract_code:false,subscribe:false,blocking_subscribe:false}).await?;
    match response(c).await?{ContractResponse::GetResponse{key:k,state,..} if k==key=>{ensure!(state.len()<=MAX_CAPSULE+1,"state cap");p.state(&state).map_err(|e|anyhow!("{e}"))?;Ok(state.to_vec())},_=>bail!("unexpected get response")}
}
async fn submit(c:&mut WebApi,key:ContractKey,state:Vec<u8>)->Result<()>{
    send(c,ContractRequest::Update{key,data:UpdateData::Delta(StateDelta::from(state))}).await?;
    match response(c).await?{ContractResponse::UpdateResponse{key:k,..} if k==key=>Ok(()),_=>bail!("unexpected update response")}
}
async fn reject_request(c:&mut WebApi,req:ContractRequest<'static>)->Result<()>{
    send(c,req).await?;
    tokio::time::timeout(WAIT,async{loop{match c.recv().await{
        Err(e)=>{match e.kind(){ErrorKind::RequestError(RequestError::ContractError(_))|ErrorKind::OperationError{..}=>{eprintln!("Host rejected invalid capsule update: {e}");return Ok(())},_=>bail!("transport failure, not a verified contract rejection: {e}")}},
        Ok(HostResponse::ContractResponse(ContractResponse::UpdateNotification{..}))=>continue,
        Ok(_)=>bail!("invalid update was not explicitly rejected"),
    }}}).await?
}
#[tokio::main]
async fn main()->Result<()>{
    let a:Vec<String>=std::env::args().collect();ensure!(a.len()==5,"usage: capsule-cli init|submit|read|status|probe-invalid|probe-invalid-params LOOPBACK WASM PARAMS");
    let op=a[1].as_str();ensure!(["init","submit","read","status","probe-invalid","probe-invalid-params"].contains(&op),"unknown operation");
    let addr:SocketAddr=a[2].parse()?;ensure!(addr.ip().is_loopback(),"only loopback node API");
    let wasm=bounded(Path::new(&a[3]),8*1024*1024)?;let raw=bounded(Path::new(&a[4]),MAX_PARAM)?;
    // Deliberate operator-only negative proof: do not bypass local checks for
    // normal operations. Send only a known-invalid signed parameter fixture.
    if op=="probe-invalid-params"{
        let invalid:CapsuleParams=serde_json::from_slice(&raw)?;
        ensure!(invalid.validate().is_err(),"negative probe requires invalid consent");
        ensure!(wasm.starts_with(b"\0asm"),"raw reviewed wasm required");
        let contract:ContractContainer=ContractWasmAPIVersion::V1(WrappedContract::new(Arc::new(ContractCode::from(wasm)),Parameters::from(serde_json::to_vec(&invalid)?))).into();
        let mut c=connect(addr).await?;
        reject_request(&mut c,ContractRequest::Put{contract,state:WrappedState::new(EMPTY.to_vec()),related_contracts:RelatedContracts::new(),subscribe:false,blocking_subscribe:false}).await?;
        println!("{{\"rejected\":true}}");return Ok(());
    }
    let p=CapsuleParams::decode(&raw).map_err(|e|anyhow!("{e}"))?;let contract=container(&wasm,&p)?;let key=contract.key();
    let mut c=connect(addr).await?;
    match op{
        "init"=>{
            send(&mut c,ContractRequest::Put{contract,state:WrappedState::new(EMPTY.to_vec()),related_contracts:RelatedContracts::new(),subscribe:false,blocking_subscribe:false}).await?;
            match response(&mut c).await?{ContractResponse::PutResponse{key:k} if k==key=>println!("{{\"initialized\":true}}"),_=>bail!("unexpected put response")}
        },
        "submit"=>{let bytes=input()?;let state=p.ready_state(&bytes).map_err(|e|anyhow!("{e}"))?;submit(&mut c,key,state).await?;println!("{{\"accepted\":true}}")},
        "read"=>{let s=read_state(&mut c,key,&p).await?;ensure!(s.first()==Some(&1),"capsule not yet available");std::io::stdout().write_all(&s[1..])?},
        "status"=>{let s=read_state(&mut c,key,&p).await?;println!("{{\"ready\":{}}}",s.first()==Some(&1))},
        "probe-invalid"=>{let bytes=input()?;ensure!(p.payload(&bytes).is_err(),"probe requires invalid bytes");let mut state=vec![1];state.extend(bytes);reject_request(&mut c,ContractRequest::Update{key,data:UpdateData::Delta(StateDelta::from(state))}).await?;println!("{{\"rejected\":true}}")},
        _=>unreachable!(),
    }
    Ok(())
}
