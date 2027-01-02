//! Bounded authenticated board state. This is a test-room contract, not the public board.
use ed25519_dalek::{Signature, VerifyingKey};
use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
#[cfg(feature = "capsule-core")]
pub mod capsule;
#[cfg(feature = "encrypted-capsule-core")]
pub mod encrypted_capsule;
#[cfg(all(feature = "encrypted-capsule-contract", any(feature = "contract", feature = "capsule-contract")))]
compile_error!("build encrypted capsule WASM separately");
#[cfg(all(feature = "contract", feature = "capsule-contract"))]
compile_error!("build board and capsule WASM contracts separately");

pub const MAX_WRITERS: usize = 8;
pub const SLOTS: u16 = 32;
pub const MAX_TEXT_BYTES: usize = 512;
pub const MAX_EVENTS: usize = 2 * MAX_WRITERS * SLOTS as usize;
pub const MAX_WIRE_BYTES: usize = 2 * 1024 * 1024;

pub type Key = [u8; 32];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Params {
    pub room_id: Key,
    pub moderator: Key,
    pub writers: Vec<Key>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind { Post, Tombstone }
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Slot { pub author: Key, pub seq: u16 }
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Event {
    pub author: Key,
    pub seq: u16,
    pub kind: Kind,
    pub text: String,
    pub target: Option<Slot>,
    pub signature: Vec<u8>,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BoardState { pub events: Vec<Event> }
type Index = (Kind, Key, u16);

fn failure(s: &str) -> ContractError { ContractError::Other(s.to_owned()) }
fn decode<T: serde::de::DeserializeOwned>(b: &[u8]) -> Result<T, ContractError> {
    if b.len() > MAX_WIRE_BYTES { return Err(failure("wire cap")); }
    serde_json::from_slice(b).map_err(|e| ContractError::Deser(e.to_string()))
}
fn encoded<T: Serialize>(s: &T) -> Result<Vec<u8>, ContractError> {
    let b = serde_json::to_vec(s).map_err(|e| failure(&e.to_string()))?;
    if b.len() > MAX_WIRE_BYTES { return Err(failure("wire cap")); }
    Ok(b)
}
impl Params {
    pub fn validate(&self) -> Result<(), ContractError> {
        if self.writers.is_empty() || self.writers.len() > MAX_WRITERS
            || self.writers.windows(2).any(|p| p[0] >= p[1])
            || self.writers.binary_search(&self.moderator).is_err() {
            return Err(failure("invalid room admission parameters"));
        }
        for key in &self.writers {
            let k = VerifyingKey::from_bytes(key).map_err(|_| failure("invalid writer key"))?;
            if k.is_weak() { return Err(failure("weak writer key")); }
        }
        Ok(())
    }
}
impl Event {
    pub fn signing_bytes(&self, p: &Params) -> Result<Vec<u8>, ContractError> {
        if self.text.len() > MAX_TEXT_BYTES { return Err(failure("text cap")); }
        let mut b = b"sanguine-board-v1\0".to_vec();
        b.extend(p.room_id);
        p.validate()?;
        b.extend(p.moderator);
        b.push(p.writers.len() as u8);
        for k in &p.writers { b.extend(k); }
        b.extend(self.author);
        b.extend(self.seq.to_be_bytes());
        b.push(match self.kind { Kind::Post => 0, Kind::Tombstone => 1 });
        b.extend((self.text.len() as u16).to_be_bytes());
        b.extend(self.text.as_bytes());
        match &self.target {
            None => b.push(0),
            Some(t) => { b.push(1); b.extend(t.author); b.extend(t.seq.to_be_bytes()); }
        }
        Ok(b)
    }
    pub fn verify(&self, p: &Params) -> Result<(), ContractError> {
        if self.seq >= SLOTS || p.writers.binary_search(&self.author).is_err() {
            return Err(failure("unauthorized or out-of-range writer slot"));
        }
        match (&self.kind, &self.target) {
            (Kind::Post, None) if !self.text.trim().is_empty() => {},
            (Kind::Tombstone, Some(t)) if self.author == p.moderator &&
                self.text.is_empty() && self.seq == t.seq &&
                p.writers.binary_search(&t.author).is_ok() => {},
            _ => return Err(failure("invalid operation")),
        }
        let key = VerifyingKey::from_bytes(&self.author).map_err(|_| failure("bad key"))?;
        let sig = Signature::from_slice(&self.signature).map_err(|_| failure("bad signature"))?;
        key.verify_strict(&self.signing_bytes(p)?, &sig)
            .map_err(|_| failure("signature verification failed"))
    }
    fn index(&self) -> Index {
        (self.kind, self.target.as_ref().map(|t| t.author).unwrap_or(self.author), self.seq)
    }
}
impl BoardState {
    pub fn validate(&self, p: &Params) -> Result<(), ContractError> {
        p.validate()?;
        if self.events.len() > MAX_EVENTS { return Err(failure("event cap")); }
        let mut prev = None;
        for event in &self.events {
            event.verify(p)?;
            let id = event.index();
            if prev.is_some_and(|x| x >= id) { return Err(failure("noncanonical event order")); }
            prev = Some(id);
        }
        Ok(())
    }
    /// Per-slot deterministic minimum of canonical encodings. Union of slots:
    /// associative, commutative, idempotent. Tombstones occupy independent target slots.
    pub fn merge(&self, other: &Self, p: &Params) -> Result<Self, ContractError> {
        self.validate(p)?;
        other.validate(p)?;
        let mut m: BTreeMap<Index, (Vec<u8>, Event)> = BTreeMap::new();
        for e in self.events.iter().chain(other.events.iter()) {
            let bytes = encoded(e)?;
            let key = e.index();
            if m.get(&key).is_none_or(|(old, _)| bytes < *old) {
                m.insert(key, (bytes, e.clone()));
            }
        }
        let state = Self { events: m.into_values().map(|(_, e)| e).collect() };
        state.validate(p)?;
        encoded(&state)?;
        Ok(state)
    }
    pub fn visible_posts(&self) -> Vec<&Event> {
        self.events.iter().filter(|e| e.kind == Kind::Post &&
            self.events.binary_search_by_key(&(Kind::Tombstone, e.author, e.seq), Event::index).is_err()
        ).collect()
    }
}
fn params(p: Parameters<'static>) -> Result<Params, ContractError> {
    let p: Params = decode(p.as_ref())?;
    p.validate()?;
    Ok(p)
}
fn board(b: &[u8], p: &Params) -> Result<BoardState, ContractError> {
    let s: BoardState = if b.is_empty() { BoardState::default() } else { decode(b)? };
    s.validate(p)?;
    Ok(s)
}

pub struct Contract;
#[cfg_attr(feature = "contract", contract)]
impl ContractInterface for Contract {
    fn validate_state(parameters: Parameters<'static>, state: State<'static>,
        _related: RelatedContracts<'static>) -> Result<ValidateResult, ContractError> {
        board(state.as_ref(), &params(parameters)?)?;
        Ok(ValidateResult::Valid)
    }
    fn update_state(parameters: Parameters<'static>, state: State<'static>,
        data: Vec<UpdateData<'static>>) -> Result<UpdateModification<'static>, ContractError> {
        let p = params(parameters)?;
        if data.len() > 8 { return Err(failure("update batch cap")); }
        let mut s = board(state.as_ref(), &p)?;
        for d in data {
            match d {
                UpdateData::State(b) => s = s.merge(&board(&b, &p)?, &p)?,
                UpdateData::Delta(b) => s = s.merge(&board(&b, &p)?, &p)?,
                UpdateData::StateAndDelta { state, delta } => {
                    s = s.merge(&board(&state, &p)?, &p)?;
                    s = s.merge(&board(&delta, &p)?, &p)?;
                },
                _ => return Err(ContractError::InvalidUpdate),
            }
        }
        Ok(UpdateModification::valid(State::from(encoded(&s)?)))
    }
    fn summarize_state(parameters: Parameters<'static>, state: State<'static>)
        -> Result<StateSummary<'static>, ContractError> {
        let p = params(parameters)?;
        Ok(StateSummary::from(encoded(&board(&state, &p)?)?))
    }
    fn get_state_delta(parameters: Parameters<'static>, state: State<'static>, summary: StateSummary<'static>)
        -> Result<StateDelta<'static>, ContractError> {
        let p = params(parameters)?;
        let source = board(&state, &p)?;
        let target = board(&summary, &p)?;
        let mut events = Vec::new();
        for e in source.events {
            let idx = e.index();
            let send = match target.events.binary_search_by_key(&idx, Event::index) {
                Ok(i) => encoded(&e)? < encoded(&target.events[i])?,
                Err(_) => true,
            };
            if send { events.push(e); }
        }
        if events.is_empty() { return Ok(StateDelta::from(Vec::new())); }
        Ok(StateDelta::from(encoded(&BoardState { events })?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{SigningKey, Signer};
    fn fixture() -> (Params, SigningKey, SigningKey) {
        let a = SigningKey::from_bytes(&[11;32]);
        let b = SigningKey::from_bytes(&[22;32]);
        let mut writers = vec![a.verifying_key().to_bytes(), b.verifying_key().to_bytes()];
        writers.sort();
        (Params { room_id: [7;32], moderator: a.verifying_key().to_bytes(), writers }, a, b)
    }
    fn sign(p: &Params, k: &SigningKey, seq: u16, text: &str, target: Option<Slot>) -> Event {
        let mut e = Event { author: k.verifying_key().to_bytes(), seq, kind:
            if target.is_some() { Kind::Tombstone } else { Kind::Post },
            text: text.into(), target, signature: vec![] };
        e.signature = k.sign(&e.signing_bytes(p).unwrap()).to_bytes().to_vec(); e
    }
    fn one(e: Event) -> BoardState { BoardState { events: vec![e] } }
    #[test]
    fn merge_laws_and_replay() {
        let (p,a,b)=fixture();
        let x=one(sign(&p,&a,0,"a",None));
        let y=one(sign(&p,&b,0,"b",None));
        let z=one(sign(&p,&a,0,"conflict",None));
        assert_eq!(x.merge(&x,&p).unwrap(),x);
        assert_eq!(x.merge(&y,&p).unwrap(),y.merge(&x,&p).unwrap());
        assert_eq!(x.merge(&y,&p).unwrap().merge(&z,&p).unwrap(),
                   x.merge(&y.merge(&z,&p).unwrap(),&p).unwrap());
    }
    #[test]
    fn moderated_target_stays_hidden_even_after_replay() {
        let (p,a,b)=fixture();
        let post=one(sign(&p,&b,2,"message",None));
        let tomb=one(sign(&p,&a,2,"",Some(Slot { author:b.verifying_key().to_bytes(),seq:2 })));
        let merged=tomb.merge(&post,&p).unwrap();
        assert!(merged.visible_posts().is_empty());
        assert_eq!(merged.merge(&post,&p).unwrap(),merged);
    }
    #[test]
    fn rejects_unauthorized_tamper_wrong_room_and_bounds() {
        let (p,a,b)=fixture();
        let outsider=SigningKey::from_bytes(&[99;32]);
        assert!(one(sign(&p,&outsider,0,"x",None)).validate(&p).is_err());
        let mut e=sign(&p,&a,0,"x",None); e.text="tampered".into();
        assert!(one(e).validate(&p).is_err());
        assert!(one(sign(&p,&b,0,"",Some(Slot { author:a.verifying_key().to_bytes(),seq:0 }))).validate(&p).is_err());
        assert!(one(sign(&p,&b,SLOTS,"x",None)).validate(&p).is_err());
        let mut other=p.clone(); other.room_id=[8;32];
        assert!(one(sign(&p,&a,0,"x",None)).validate(&other).is_err());
        let mut other=p.clone(); other.moderator=b.verifying_key().to_bytes();
        assert!(one(sign(&p,&a,0,"x",None)).validate(&other).is_err());
    }
}
