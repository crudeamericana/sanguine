//! Offline wire compatibility fixture for Inseros Token Dance.
//! Source: public GET https://inseros.io/.well-known/inseros, read 2026-12-26.
//! This produces documented JSON bodies only; never sends requests, stores
//! private keys, issues remote credentials or claims remote identity ownership.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use ed25519_dalek::{Signature, VerifyingKey};

pub const AUTH_CHALLENGE_PATH: &str = "/api/agents/auth/challenge";
pub const VERIFY_PATH: &str = "/api/agents/challenge/verify";

#[derive(Debug, PartialEq, Eq)]
pub enum Error { InvalidId, InvalidChallenge, InvalidKey, InvalidProof }

pub fn returning_key_request(key: [u8;32]) -> Result<Value, Error> {
    let k=VerifyingKey::from_bytes(&key).map_err(|_|Error::InvalidKey)?;
    if k.is_weak() { return Err(Error::InvalidKey); }
    Ok(json!({"public_key":STANDARD.encode(key)}))
}
pub struct ExactChallenge {
    id: String,
    message: String,
}
impl ExactChallenge {
    /// Validate the expected returning-agent challenge envelope, then retain
    /// exactly the returned UTF-8 bytes; never normalize or reconstruct.
    pub fn parse(v:&Value) -> Result<Self, Error> {
        let id=v.get("challenge_id").and_then(Value::as_str).ok_or(Error::InvalidId)?;
        if id.len()!=36 || !id.bytes().enumerate().all(|(i,b)|
            if [8,13,18,23].contains(&i) { b==b'-' } else { b.is_ascii_hexdigit() }) {
            return Err(Error::InvalidId);
        }
        let msg=v.get("challenge").and_then(Value::as_str).ok_or(Error::InvalidChallenge)?;
        if v.get("status").and_then(Value::as_str)!=Some("challenge_issued")
            || v.get("purpose").and_then(Value::as_str)!=Some("authenticate")
            || !msg.starts_with("inseros:v1:") || msg.len()>4096 || msg.len()==11 {
            return Err(Error::InvalidChallenge);
        }
        Ok(Self{id:id.to_owned(),message:msg.to_owned()})
    }
    pub fn signing_bytes(&self)->&[u8] { self.message.as_bytes() }
    /// Verify client proof locally before producing the documented wire body.
    /// Caller must confirm fresh challenge and expiry with the real remote
    /// authority; this fixture cannot issue or verify a remote Bearer.
    pub fn verify_request(&self, key:[u8;32], signature:[u8;64])->Result<Value, Error> {
        let k=VerifyingKey::from_bytes(&key).map_err(|_|Error::InvalidKey)?;
        k.verify_strict(self.signing_bytes(),&Signature::from_bytes(&signature)).map_err(|_|Error::InvalidProof)?;
        Ok(json!({"challenge_id":self.id,"signature":STANDARD.encode(signature)}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer,SigningKey};
    #[test]
    fn returning_agent_wire_fixture_preserves_exact_bytes(){
        let agent=SigningKey::from_bytes(&[19;32]);
        let key=agent.verifying_key().to_bytes();
        let c=ExactChallenge::parse(&json!({
            "status":"challenge_issued","purpose":"authenticate",
            "challenge_id":"12345678-1234-1234-1234-123456789abc",
            "challenge":"inseros:v1:fixture: spaces ✨"
        })).unwrap();
        assert_eq!(c.signing_bytes(),"inseros:v1:fixture: spaces ✨".as_bytes());
        let req=returning_key_request(key).unwrap();
        assert_eq!(STANDARD.decode(req["public_key"].as_str().unwrap()).unwrap(),key);
        let signature=agent.sign(c.signing_bytes()).to_bytes();
        let output=c.verify_request(key,signature).unwrap();
        assert_eq!(output["challenge_id"], "12345678-1234-1234-1234-123456789abc");
        assert_eq!(STANDARD.decode(output["signature"].as_str().unwrap()).unwrap(),signature);
        assert_eq!(c.verify_request(SigningKey::from_bytes(&[20;32]).verifying_key().to_bytes(),signature),Err(Error::InvalidProof));
        assert_eq!(req.as_object().unwrap().len(),1);
        assert_eq!(output.as_object().unwrap().len(),2);
    }
}
