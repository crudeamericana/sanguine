// Run only against an explicitly provisioned isolated local Ollama service.
// No installation, no pulls, no account or credentials. Synthetic proof data only.
import assert from "node:assert/strict";
import {discoverOllama,ollamaAdapter} from "./ollama.mjs";
const port=Number(process.argv[2]||11434);
const model="qwen3:0.6b";
const digest="7df6b6e09427a769808717c0a93cadc4ae99ed4eb8bf5ca557c90846becea435";
const list=await discoverOllama(port,{approved:true});
assert.ok(list.some(x=>x.name===model&&x.digest===digest),"Pinned model not installed; explicit preparation required");
const adapter=ollamaAdapter({port,model,digest});
const answer=await adapter.turn({prompt:"In one word, what color is a ripe banana? Reply exactly: yellow"});
assert.equal(typeof answer.text,"string","Expected actual text inference");
assert.match(answer.text,/\byellow\b/i);
assert.ok(adapter.usage.promptTokens>0&&adapter.usage.outputTokens>0,"Missing evaluated token evidence");
console.log("PASS: pinned local Qwen3 inference reached actual evaluation; prompt="+adapter.usage.promptTokens+" output="+adapter.usage.outputTokens);
