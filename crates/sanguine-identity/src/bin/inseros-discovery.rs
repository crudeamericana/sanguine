//! Validate an anonymous public discovery response supplied by the trusted host.
use std::io::Read;
use sanguine_identity::inseros::PublicProtocol;
fn main() -> Result<(), String> {
    let mut bytes = Vec::new();
    std::io::stdin().take(1024*1024+1).read_to_end(&mut bytes).map_err(|_| "discovery read failed".to_string())?;
    let verified = PublicProtocol::parse_orientation(&bytes).map_err(|e| format!("discovery rejected: {e:?}"))?;
    println!("public orientation verified; MCP endpoint: {}", verified.public_mcp());
    Ok(())
}
