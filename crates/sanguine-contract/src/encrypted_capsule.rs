//! Separate encrypted capsule contract: authenticates exact ciphertext and signed
//! consent, never sees plaintext, recipient secret keys or original proof metadata.
use ed25519_dalek::{Signature, VerifyingKey};
use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const MAX_CAPSULE: usize = 64 * 1024 + 16;
pub const MAX_PARAM: usize = 4096;
pub const EMPTY: &[u8] = &[0];
const DOMAIN: &[u8] = b"paradise-freenet-encrypted-capsule-v1\0";
fn fail(s: &str) -> ContractError { ContractError::Other(s.to_owned()) }
fn sha(b: &[u8]) -> [u8; 32] { Sha256::digest(b).into() }

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CapsuleDescriptor {
    pub session: [u8; 16],
    pub sender: [u8; 32],
    pub recipient: [u8; 32],
    pub recipient_encryption: [u8; 32],
    pub ephemeral: [u8; 32],
    pub nonce: [u8; 12],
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
        if self.session == [0; 16] || self.sender == self.recipient || self.recipient_encryption == [0; 32] || self.ephemeral == [0; 32]
            || self.recipient_encryption == self.ephemeral || self.nonce == [0; 12]
            || self.digest == [0; 32] || self.size <= 16
            || self.size as usize > MAX_CAPSULE || !self.rights_confirmed {
            return Err(fail("invalid exact capsule descriptor"));
        }
        for bytes in [&self.sender, &self.recipient] {
            let k=VerifyingKey::from_bytes(bytes).map_err(|_|fail("invalid transport key"))?;
            if k.is_weak() { return Err(fail("weak transport key")); }
        }
        let mut b = DOMAIN.to_vec();
        b.extend(self.session); b.extend(self.sender); b.extend(self.recipient);
        b.extend(self.recipient_encryption); b.extend(self.ephemeral); b.extend(self.nonce);
        b.extend(self.size.to_be_bytes()); b.push(1); b.extend(self.digest);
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
    // Only exact ciphertext is immutable. AEAD and original creator proofs are
    // verified by the recipient endpoint after decryption.
    pub fn payload(&self, bytes: &[u8]) -> Result<(), ContractError> {
        self.validate()?;
        if bytes.len()!=self.descriptor.size as usize || bytes.len()>MAX_CAPSULE || sha(bytes)!=self.descriptor.digest {
            return Err(fail("capsule digest/length mismatch"));
        }
        Ok(())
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
#[cfg_attr(feature="encrypted-capsule-contract", contract)]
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
    fn fixture(bytes:&[u8])->CapsuleParams{
        let a=SigningKey::from_bytes(&[11;32]);let b=SigningKey::from_bytes(&[22;32]);
        let d=CapsuleDescriptor{session:[1;16],sender:a.verifying_key().to_bytes(),recipient:b.verifying_key().to_bytes(),recipient_encryption:[3;32],ephemeral:[4;32],nonce:[5;12],digest:sha(bytes),size:bytes.len() as u32,rights_confirmed:true};
        let offer=a.sign(&d.offer_bytes().unwrap()).to_bytes().to_vec();let accept=b.sign(&d.accept_bytes(&offer).unwrap()).to_bytes().to_vec();CapsuleParams{descriptor:d,offer_signature:offer,accept_signature:accept}
    }
    #[test] fn immutable_exact_ciphertext(){
        let bytes=[42;128];let p=fixture(&bytes);let state=p.ready_state(&bytes).unwrap();
        assert_eq!(p.merge(EMPTY,&state).unwrap(),state);assert_eq!(p.merge(&state,EMPTY).unwrap(),state);
        assert_eq!(p.merge(&state,&state).unwrap(),state);assert!(p.payload(&[43;128]).is_err());
        assert!(p.payload(&bytes[..127]).is_err());assert!(p.state(&[]).is_err());
        assert_eq!(p.delta(&state,EMPTY).unwrap(),state);assert_eq!(p.delta(&state,&p.summary(&state).unwrap()).unwrap(),Vec::<u8>::new());
    }
    #[test] fn encryption_binding_is_signed(){
        let p=fixture(&[42;128]);let mut q=p.clone();q.descriptor.recipient_encryption[0]^=1;assert!(q.validate().is_err());
        let mut q=p.clone();q.descriptor.ephemeral[0]^=1;assert!(q.validate().is_err());
        let mut q=p.clone();q.descriptor.nonce[0]^=1;assert!(q.validate().is_err());
        let mut q=p.clone();q.descriptor.session[0]^=1;assert!(q.validate().is_err());
        let mut q=p.clone();q.descriptor.rights_confirmed=false;assert!(q.validate().is_err());
        let mut q=p.clone();q.accept_signature[0]^=1;assert!(q.validate().is_err());
        assert!(CapsuleParams::decode(&[0;MAX_PARAM+1]).is_err());
    }
}
