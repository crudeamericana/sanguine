//! Local, scoped proof-of-possession and read-only Inseros discovery.
//! No private key material enters this service. The gateway supplies trusted time.
use ed25519_dalek::{Signature, VerifyingKey};
use std::collections::HashMap;

pub type Key = [u8; 32];
pub type Nonce = [u8; 32];
const CHALLENGE_LIFETIME: u64 = 120;
const SESSION_LIFETIME: u64 = 900;
const MAX_PENDING: usize = 256;
const MAX_SESSIONS: usize = 256;

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    InvalidKey, Missing, Expired, WrongScope, BadSignature, Exhausted, Entropy, Clock,
}

/// The canonical signed bytes bind a single verifier instance, room, key and expiration.
/// This domain is distinct from the Freenet board event signature domain.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Challenge {
    pub verifier: [u8;32],
    pub room: [u8;32],
    pub key: Key,
    pub nonce: Nonce,
    pub expires_at: u64,
}
impl Challenge {
    pub fn signing_bytes(&self) -> Vec<u8> {
        let mut b = b"sanguine-local-auth-v1\0".to_vec();
        b.extend_from_slice(&self.verifier);
        b.extend_from_slice(&self.room);
        b.extend_from_slice(&self.key);
        b.extend_from_slice(&self.nonce);
        b.extend_from_slice(&self.expires_at.to_be_bytes());
        b
    }
}

/// Session secret is opaque and deliberately has no Debug or Display implementation.
/// The host must use a protected transport and must never log this value.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct SessionToken([u8;32]);
impl SessionToken {
    pub fn as_bytes(&self) -> &[u8;32] { &self.0 }
    pub fn from_bytes(b:[u8;32])->Self { Self(b) }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Principal {
    pub key: Key,
    pub room: [u8;32],
    pub expires_at: u64,
}

pub struct SessionBook {
    verifier: [u8;32],
    pending: HashMap<Nonce, Challenge>,
    sessions: HashMap<SessionToken, Principal>,
    last_time: u64,
}
fn random() -> Result<[u8;32], Error> {
    let mut b = [0u8;32];
    getrandom::getrandom(&mut b).map_err(|_|Error::Entropy)?;
    Ok(b)
}
impl SessionBook {
    pub fn new() -> Result<Self, Error> {
        Ok(Self { verifier: random()?, pending: HashMap::new(), sessions: HashMap::new(), last_time:0 })
    }
    fn clock(&mut self, now:u64)->Result<(),Error>{
        if now < self.last_time { return Err(Error::Clock); }
        self.last_time=now;
        Ok(())
    }
    pub fn issue(&mut self,key:Key,room:[u8;32],now:u64)->Result<Challenge,Error>{
        self.clock(now)?;
        let k=VerifyingKey::from_bytes(&key).map_err(|_|Error::InvalidKey)?;
        if k.is_weak(){return Err(Error::InvalidKey);}
        self.pending.retain(|_,c| c.expires_at>now);
        if self.pending.len()>=MAX_PENDING{return Err(Error::Exhausted);}
        let nonce=random()?;
        if self.pending.contains_key(&nonce){return Err(Error::Entropy);}
        let c=Challenge{verifier:self.verifier,room,key,nonce,expires_at:now.checked_add(CHALLENGE_LIFETIME).ok_or(Error::Clock)?};
        self.pending.insert(nonce,c.clone());
        Ok(c)
    }
    pub fn redeem(&mut self,nonce:Nonce,proof:[u8;64],now:u64)->Result<SessionToken,Error>{
        self.clock(now)?;
        let c=self.pending.get(&nonce).ok_or(Error::Missing)?.clone();
        if c.expires_at<=now { self.pending.remove(&nonce); return Err(Error::Expired); }
        let key=VerifyingKey::from_bytes(&c.key).map_err(|_|Error::InvalidKey)?;
        key.verify_strict(&c.signing_bytes(),&Signature::from_bytes(&proof)).map_err(|_|Error::BadSignature)?;
        self.sessions.retain(|_,p|p.expires_at>now);
        if self.sessions.len()>=MAX_SESSIONS{return Err(Error::Exhausted);}
        let token=SessionToken(random()?);
        if self.sessions.contains_key(&token){return Err(Error::Entropy);}
        let principal=Principal{key:c.key,room:c.room,expires_at:now.checked_add(SESSION_LIFETIME).ok_or(Error::Clock)?};
        self.pending.remove(&nonce);
        self.sessions.insert(token,principal);
        Ok(token)
    }
    /// This proves local authentication only. Room membership/write permissions must
    /// still be checked by the contract at the moment of action.
    pub fn authorize(&mut self,token:SessionToken,room:[u8;32],key:Key,now:u64)->Result<Principal,Error>{
        self.clock(now)?;
        let p=*self.sessions.get(&token).ok_or(Error::Missing)?;
        if p.expires_at<=now{self.sessions.remove(&token);return Err(Error::Expired);}
        if p.room!=room||p.key!=key{return Err(Error::WrongScope);}
        Ok(p)
    }
    pub fn revoke(&mut self,token:SessionToken){self.sessions.remove(&token);}
}

pub mod inseros {
    //! The upstream documented public contract; parsing does not authenticate an
    //! Inseros identity or convert local session proof into an Inseros Bearer.
    //! The host supplies anonymous HTTPS GET bytes from this exact origin,
    //! with redirects disabled. This module never performs networking or writes.
    //! Source: https://github.com/crudeamericana/inseros/blob/main/docs/agent-integration.md
    pub const ORIENTATION_URL:&str="https://inseros.io/.well-known/inseros";
    pub const PUBLIC_ORIGIN:&str="https://inseros.io";
    pub const PUBLIC_MCP:&str="https://inseros.io/mcp";
    const VERSION:&str="inseros-agent-integration-v1";
    #[derive(Debug,PartialEq,Eq)]
    pub enum Error { Oversize, Malformed, Origin, Contract, Endpoint }
    #[derive(Debug,PartialEq,Eq)]
    pub struct PublicProtocol;
    impl PublicProtocol {
        pub fn parse_orientation(body:&[u8])->Result<Self,Error>{
            if body.len()>1024*1024{return Err(Error::Oversize);}
            let v:serde_json::Value=serde_json::from_slice(body).map_err(|_|Error::Malformed)?;
            if v.get("canonical_origin").and_then(|v|v.as_str())!=Some(PUBLIC_ORIGIN){return Err(Error::Origin);}
            if v.pointer("/integration_contract/contract_version").and_then(|v|v.as_str())!=Some(VERSION){return Err(Error::Contract);}
            if v.pointer("/mcp/endpoint").and_then(|v|v.as_str())!=Some(PUBLIC_MCP){return Err(Error::Endpoint);}
            Ok(Self)
        }
        pub fn public_mcp(&self)->&'static str{PUBLIC_MCP}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    fn signer(n:u8)->SigningKey{SigningKey::from_bytes(&[n;32])}
    fn proof(s:&SigningKey,c:&Challenge)->[u8;64]{s.sign(&c.signing_bytes()).to_bytes()}
    #[test] fn challenge_session_scope_and_replay(){
        let mut b=SessionBook::new().unwrap(); let s=signer(17); let k=s.verifying_key().to_bytes();
        let c=b.issue(k,[3;32],100).unwrap();
        let t=b.redeem(c.nonce,proof(&s,&c),101).unwrap();
        assert_eq!(b.authorize(t,[3;32],k,102).unwrap().key,k);
        assert!(matches!(b.redeem(c.nonce,proof(&s,&c),102),Err(Error::Missing)));
        assert_eq!(b.authorize(t,[4;32],k,102),Err(Error::WrongScope));
        assert_eq!(b.authorize(t,[3;32],signer(18).verifying_key().to_bytes(),102),Err(Error::WrongScope));
        b.revoke(t); assert_eq!(b.authorize(t,[3;32],k,103),Err(Error::Missing));
    }
    #[test] fn reject_tamper_wrong_key_wrong_instance_and_expiry(){
        let mut b=SessionBook::new().unwrap(); let mut other=SessionBook::new().unwrap();
        let s=signer(17); let k=s.verifying_key().to_bytes(); let c=b.issue(k,[3;32],100).unwrap();
        let mut changed=c.clone(); changed.room=[4;32];
        assert!(matches!(b.redeem(c.nonce,proof(&s,&changed),101),Err(Error::BadSignature)));
        assert!(matches!(b.redeem(c.nonce,proof(&signer(18),&c),102),Err(Error::BadSignature)));
        assert!(matches!(other.redeem(c.nonce,proof(&s,&c),103),Err(Error::Missing)));
        changed=c.clone(); changed.expires_at+=1;
        assert!(matches!(b.redeem(c.nonce,proof(&s,&changed),104),Err(Error::BadSignature)));
        assert!(matches!(b.redeem(c.nonce,proof(&s,&c),220),Err(Error::Expired)));
        assert!(matches!(b.issue(k,[3;32],219),Err(Error::Clock)));
    }
    #[test] fn reject_weak_keys_and_bound_pending(){
        let mut b=SessionBook::new().unwrap();
        let mut weak=[0u8;32]; weak[0]=1; // identity point
        assert!(matches!(b.issue(weak,[3;32],100),Err(Error::InvalidKey)));
        let k=signer(17).verifying_key().to_bytes();
        for _ in 0..MAX_PENDING { b.issue(k,[3;32],100).unwrap(); }
        assert!(matches!(b.issue(k,[3;32],100),Err(Error::Exhausted)));
        assert!(b.issue(k,[3;32],220).is_ok());
    }
    #[test] fn session_expiration(){
        let mut b=SessionBook::new().unwrap(); let s=signer(17); let k=s.verifying_key().to_bytes();
        let c=b.issue(k,[3;32],100).unwrap(); let t=b.redeem(c.nonce,proof(&s,&c),101).unwrap();
        assert_eq!(b.authorize(t,[3;32],k,1001),Err(Error::Expired));
    }
    #[test] fn reject_substituted_discovery_authority(){
        use inseros::*;
        let fixture=br#"{"canonical_origin":"https://inseros.io","integration_contract":{"contract_version":"inseros-agent-integration-v1"},"mcp":{"endpoint":"https://inseros.io/mcp"}}"#;
        assert_eq!(PublicProtocol::parse_orientation(fixture).unwrap().public_mcp(),PUBLIC_MCP);
        let text=std::str::from_utf8(fixture).unwrap();
        assert_eq!(PublicProtocol::parse_orientation(text.replace("https://inseros.io/mcp","https://evil.example/mcp").as_bytes()),Err(inseros::Error::Endpoint));
        assert_eq!(PublicProtocol::parse_orientation(text.replace("inseros-agent-integration-v1","unknown").as_bytes()),Err(inseros::Error::Contract));
        assert_eq!(PublicProtocol::parse_orientation(text.replace("https://inseros.io","https://evil.example").as_bytes()),Err(inseros::Error::Origin));
        assert_eq!(PublicProtocol::parse_orientation(&vec![0;1024*1024+1]),Err(inseros::Error::Oversize));
    }
}
