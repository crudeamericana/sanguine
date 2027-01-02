//! Experimental immutable, consent-bound capsule transport contract. Not a feed,
//! original-proof verifier, access-control encryption, or public deployment.
use ed25519_dalek::{Signature, VerifyingKey};
use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const MAX_CAPSULE: usize = 64 * 1024;
pub const MAX_PARAM: usize = 4096;
pub const EMPTY: &[u8] = &[0];
const DOMAIN: &[u8] = b"paradise-freenet-capsule-v1\0";
fn fail(s: &str) -> ContractError { ContractError::Other(s.to_owned()) }
fn sha(b: &[u8]) -> [u8; 32] { Sha256::digest(b).into() }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CapsuleKind { SignedCreation, SignedBoard }
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CapsuleDescriptor {
    pub session: [u8; 16],
    pub sender: [u8; 32],
    pub recipient: [u8; 32],
    pub kind: CapsuleKind,
    pub creation_id: [u8; 32],
    pub publisher: [u8; 32],
    pub digest: [u8; 32],
    pub size: u32,
    pub rights_confirmed: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CapsuleParams {
    pub descriptor: CapsuleDescriptor,
    pub offer_signature: Vec<u8>,
    pub accept_signature: Vec<u8>,
}
impl CapsuleDescriptor {
    pub fn signing_bytes(&self) -> Result<Vec<u8>, ContractError> {
        if self.session == [0; 16] || self.sender == self.recipient || self.creation_id == [0; 32]
            || self.publisher == [0; 32] || self.digest == [0; 32] || self.size == 0
            || self.size as usize > MAX_CAPSULE || !self.rights_confirmed {
            return Err(fail("invalid exact capsule descriptor"));
        }
        for bytes in [&self.sender, &self.recipient] {
            let k=VerifyingKey::from_bytes(bytes).map_err(|_|fail("invalid transport key"))?;
            if k.is_weak() { return Err(fail("weak transport key")); }
        }
        let mut b = DOMAIN.to_vec();
        b.extend(self.session); b.extend(self.sender); b.extend(self.recipient);
        b.push(match self.kind { CapsuleKind::SignedCreation=>1, CapsuleKind::SignedBoard=>2 });
        b.extend(self.creation_id); b.extend(self.publisher); b.extend(self.digest);
        b.extend(self.size.to_be_bytes()); b.push(1);
        Ok(b)
    }
    pub fn offer_bytes(&self) -> Result<Vec<u8>, ContractError> {
        let mut bytes=b"offer\0".to_vec();bytes.extend(self.signing_bytes()?);Ok(bytes)
    }
    pub fn accept_bytes(&self, offer: &[u8]) -> Result<Vec<u8>, ContractError> {
        if offer.len()!=64 { return Err(fail("offer signature length")); }
        let mut bytes=b"accept\0".to_vec();bytes.extend(self.signing_bytes()?);bytes.extend(offer);Ok(bytes)
    }
}
impl CapsuleParams {
    pub fn validate(&self) -> Result<(), ContractError> {
        let d=&self.descriptor;
        let sender=VerifyingKey::from_bytes(&d.sender).map_err(|_|fail("sender key"))?;
        let recipient=VerifyingKey::from_bytes(&d.recipient).map_err(|_|fail("recipient key"))?;
        let offer=Signature::from_slice(&self.offer_signature).map_err(|_|fail("offer signature"))?;
        let accept=Signature::from_slice(&self.accept_signature).map_err(|_|fail("accept signature"))?;
        sender.verify_strict(&d.offer_bytes()?,&offer).map_err(|_|fail("offer verification"))?;
        recipient.verify_strict(&d.accept_bytes(&self.offer_signature)?,&accept).map_err(|_|fail("accept verification"))?;
        Ok(())
    }
    pub fn decode(bytes: &[u8]) -> Result<Self, ContractError> {
        if bytes.is_empty() || bytes.len()>MAX_PARAM { return Err(fail("parameter bounds")); }
        let p:Self=serde_json::from_slice(bytes).map_err(|e|ContractError::Deser(e.to_string()))?;
        p.validate()?;Ok(p)
    }
    // Whole raw bytes are immutable. Original creator signature and ancestry
    // validation remains the trusted endpoint's existing capsule verifier.
    pub fn payload(&self, bytes: &[u8]) -> Result<(), ContractError> {
        self.validate()?;
        if bytes.len()!=self.descriptor.size as usize || bytes.len()>MAX_CAPSULE || sha(bytes)!=self.descriptor.digest {
            return Err(fail("capsule digest/length mismatch"));
        }
        let value:serde_json::Value=serde_json::from_slice(bytes).map_err(|_|fail("capsule JSON"))?;
        let format=value.get("format").and_then(|x|x.as_str());
        match (self.descriptor.kind,format) {
            (CapsuleKind::SignedCreation,Some("paradise.creation-capsule.v1"|"paradise.creation-capsule.v2")) |
            (CapsuleKind::SignedBoard,Some("paradise.signed-board.v1")) => Ok(()),
            _=>Err(fail("capsule family mismatch")),
        }
    }
    pub fn state(&self, s:&[u8]) -> Result<(),ContractError> {
        self.validate()?;
        if s==EMPTY {return Ok(());}
        if s.first()!=Some(&1) || s.len()>MAX_CAPSULE+1 {return Err(fail("state bounds"));}
        self.payload(&s[1..])
    }
    pub fn ready_state(&self, capsule:&[u8])->Result<Vec<u8>,ContractError>{
        self.payload(capsule)?;let mut bytes=Vec::with_capacity(capsule.len()+1);bytes.push(1);bytes.extend(capsule);Ok(bytes)
    }
    pub fn merge(&self,current:&[u8],incoming:&[u8])->Result<Vec<u8>,ContractError>{
        self.state(current)?;self.state(incoming)?;
        if current==EMPTY{return Ok(incoming.to_vec());}
        if incoming==EMPTY||current==incoming{return Ok(current.to_vec());}
        Err(fail("immutable capsule conflict"))
    }
    fn summary(&self,state:&[u8])->Result<Vec<u8>,ContractError>{
        self.state(state)?;if state==EMPTY{return Ok(EMPTY.to_vec());}
        let mut s=vec![1];s.extend(self.descriptor.digest);Ok(s)
    }
    fn delta(&self,state:&[u8],summary:&[u8])->Result<Vec<u8>,ContractError>{
        let own=self.summary(state)?;let mut full=vec![1];full.extend(self.descriptor.digest);
        if summary!=EMPTY && !summary.is_empty() && summary!=full{return Err(fail("invalid capsule summary"));}
        if state==EMPTY || summary==own{return Ok(vec![]);}
        Ok(state.to_vec())
    }
}

pub struct CapsuleContract;
#[cfg_attr(feature="capsule-contract", contract)]
impl ContractInterface for CapsuleContract {
    fn validate_state(parameters:Parameters<'static>,state:State<'static>,_related:RelatedContracts<'static>)->Result<ValidateResult,ContractError>{
        CapsuleParams::decode(parameters.as_ref())?.state(state.as_ref())?;Ok(ValidateResult::Valid)
    }
    fn update_state(parameters:Parameters<'static>,state:State<'static>,data:Vec<UpdateData<'static>>)->Result<UpdateModification<'static>,ContractError>{
        let p=CapsuleParams::decode(parameters.as_ref())?;p.state(state.as_ref())?;
        if data.len()>8{return Err(fail("update batch cap"));}
        let mut s=state.as_ref().to_vec();
        for d in data{match d{
            UpdateData::State(b)=>s=p.merge(&s,&b)?,
            UpdateData::Delta(b)=>if !b.is_empty(){s=p.merge(&s,&b)?},
            UpdateData::StateAndDelta{state,delta}=>{s=p.merge(&s,&state)?;if !delta.is_empty(){s=p.merge(&s,&delta)?}},
            _=>return Err(ContractError::InvalidUpdate),
        }}
        Ok(UpdateModification::valid(State::from(s)))
    }
    fn summarize_state(parameters:Parameters<'static>,state:State<'static>)->Result<StateSummary<'static>,ContractError>{
        Ok(StateSummary::from(CapsuleParams::decode(parameters.as_ref())?.summary(state.as_ref())?))
    }
    fn get_state_delta(parameters:Parameters<'static>,state:State<'static>,summary:StateSummary<'static>)->Result<StateDelta<'static>,ContractError>{
        Ok(StateDelta::from(CapsuleParams::decode(parameters.as_ref())?.delta(state.as_ref(),summary.as_ref())?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;use ed25519_dalek::{SigningKey,Signer};
    fn fixture(kind:CapsuleKind,bytes:&[u8])->CapsuleParams{
        let a=SigningKey::from_bytes(&[11;32]);let b=SigningKey::from_bytes(&[22;32]);
        let d=CapsuleDescriptor{session:[1;16],sender:a.verifying_key().to_bytes(),recipient:b.verifying_key().to_bytes(),kind,creation_id:[3;32],publisher:[4;32],digest:sha(bytes),size:bytes.len() as u32,rights_confirmed:true};
        let offer=a.sign(&d.offer_bytes().unwrap()).to_bytes().to_vec();let accept=b.sign(&d.accept_bytes(&offer).unwrap()).to_bytes().to_vec();CapsuleParams{descriptor:d,offer_signature:offer,accept_signature:accept}
    }
    #[test] fn exact_transport_consent_and_immutable_payload(){
        let bytes=br#"{"format":"paradise.creation-capsule.v2"}"#;let p=fixture(CapsuleKind::SignedCreation,bytes);
        p.validate().unwrap();let state=p.ready_state(bytes).unwrap();assert_eq!(p.merge(EMPTY,&state).unwrap(),state);assert_eq!(p.merge(&state,EMPTY).unwrap(),state);assert_eq!(p.merge(&state,&state).unwrap(),state);
        let mut tampered=state.clone();tampered[2]^=1;assert!(p.merge(&state,&tampered).is_err());assert!(p.state(&[]).is_err());assert_eq!(p.delta(&state,EMPTY).unwrap(),state);assert_eq!(p.delta(&state,&p.summary(&state).unwrap()).unwrap(),Vec::<u8>::new());assert!(p.delta(&state,&[2]).is_err());
    }
    #[test] fn wrong_keys_session_rights_and_kind_are_denied(){
        let bytes=br#"{"format":"paradise.signed-board.v1"}"#;let p=fixture(CapsuleKind::SignedBoard,bytes);assert!(p.payload(bytes).is_ok());
        let mut changed=p.clone();changed.descriptor.session=[2;16];assert!(changed.validate().is_err());let mut changed=p.clone();changed.accept_signature[0]^=1;assert!(changed.validate().is_err());let mut changed=p.clone();changed.descriptor.rights_confirmed=false;assert!(changed.validate().is_err());let mut changed=p.clone();changed.descriptor.recipient=changed.descriptor.sender;assert!(changed.validate().is_err());let mut changed=p.clone();changed.descriptor.size=65537;assert!(changed.validate().is_err());
        assert!(fixture(CapsuleKind::SignedCreation,bytes).payload(bytes).is_err());assert!(CapsuleParams::decode(&[0;MAX_PARAM+1]).is_err());
    }
}
