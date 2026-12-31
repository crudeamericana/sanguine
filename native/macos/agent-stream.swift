#if PARADISE_AGENT_STREAM_FIXTURE
// Native QA-only, Agent-exclusive single-turn transport. Not shipped or
// registered with the ordinary provider/permission/legacy response routes.
import Foundation
import CryptoKit
import CoreFoundation
import Darwin

struct AgentStreamBinding:Equatable {
    let turnId:String,epoch:String
    static func opaque()->String{UUID().uuidString.lowercased().replacingOccurrences(of:"-",with:"")}
    static func valid(_ value:String)->Bool{value.utf8.count==32 && value.utf8.allSatisfy{(48...57).contains($0)||(97...102).contains($0)}}
    init?(turnId:String,epoch:String){guard Self.valid(turnId),Self.valid(epoch) else{return nil};self.turnId=turnId;self.epoch=epoch}
}
enum AgentStreamResult:Equatable{case completed(String),failed,cancelled}
private enum AgentStreamError:Error{case invalid}
private struct AgentStreamFrame {
    let seq:Int,kind:String,text:String?,bytes:Int?,digest:String?
}
enum AgentStreamWire {
    static let maxRequest=12000,maxFrame=4096,maxDelta=1024,maxText=8192,maxFrames=256
    static func quote(_ value:String)->String{
        var out="\""
        for scalar in value.unicodeScalars{
            switch scalar.value{
            case 34:out += "\\\""
            case 92:out += "\\\\"
            case 8:out += "\\b"
            case 9:out += "\\t"
            case 10:out += "\\n"
            case 12:out += "\\f"
            case 13:out += "\\r"
            case 0...31:out += String(format:"\\u%04x",scalar.value)
            default:out.unicodeScalars.append(scalar)
            }
        }
        return out+"\""
    }
    static func digest(_ bytes:Data)->String{SHA256.hash(data:bytes).map{String(format:"%02x",$0)}.joined()}
    static func request(_ text:String,binding:AgentStreamBinding)throws->Data{
        guard !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,text.utf8.count<=maxText else{throw AgentStreamError.invalid}
        let wire="{\"kind\":\"prompt-stream\",\"version\":1,\"turnId\":\(quote(binding.turnId)),\"epoch\":\(quote(binding.epoch)),\"text\":\(quote(text)),\"approved\":true,\"grants\":[]}\n"
        let data=Data(wire.utf8);guard data.count<=maxRequest else{throw AgentStreamError.invalid};return data
    }
    private static func integer(_ value:Any?)->Int?{
        guard let number=value as? NSNumber,CFGetTypeID(number) != CFBooleanGetTypeID() else{return nil}
        let v=number.doubleValue;guard v.isFinite,v.rounded()==v,v>=0,v<=Double(Int32.max) else{return nil};return Int(v)
    }
    fileprivate static func frame(_ line:Data,binding:AgentStreamBinding)throws->AgentStreamFrame{
        guard line.count>1,line.count<=maxFrame,line.last==10,line.dropLast().firstIndex(of:10)==nil else{throw AgentStreamError.invalid}
        let body=Data(line.dropLast())
        guard String(data:body,encoding:.utf8) != nil,
              let obj=try JSONSerialization.jsonObject(with:body) as? [String:Any],
              integer(obj["version"])==1,let turn=obj["turnId"] as? String,let epoch=obj["epoch"] as? String,
              Data(turn.utf8)==Data(binding.turnId.utf8),Data(epoch.utf8)==Data(binding.epoch.utf8),
              let seq=integer(obj["seq"]),seq<maxFrames,let kind=obj["kind"] as? String else{throw AgentStreamError.invalid}
        var keys:Set<String>=["version","turnId","epoch","seq","kind"]
        var canonical="{\"version\":1,\"turnId\":\(quote(turn)),\"epoch\":\(quote(epoch)),\"seq\":\(seq),\"kind\":\(quote(kind))"
        var text:String?,bytes:Int?,hash:String?
        switch kind{
        case "started","cancelled":break
        case "delta":
            keys.insert("text");guard let t=obj["text"] as? String,!t.isEmpty,t.utf8.count<=maxDelta else{throw AgentStreamError.invalid}
            text=t;canonical += ",\"text\":"+quote(t)
        case "completed":
            keys.formUnion(["bytes","sha256"])
            guard let n=integer(obj["bytes"]),n>0,n<=maxText,let h=obj["sha256"] as? String,h.utf8.count==64,h.utf8.allSatisfy({(48...57).contains($0)||(97...102).contains($0)}) else{throw AgentStreamError.invalid}
            bytes=n;hash=h;canonical += ",\"bytes\":"+String(n)+",\"sha256\":"+quote(h)
        case "failed":
            keys.insert("code");guard let code=obj["code"] as? String,["unavailable","invalid-response","deadline"].contains(code) else{throw AgentStreamError.invalid}
            canonical += ",\"code\":"+quote(code)
        default:throw AgentStreamError.invalid
        }
        canonical += "}\n"
        // Byte equality, not Swift String canonical equivalence. Rejects
        // duplicate keys, alternate escaping, whitespace and invalid fields.
        guard Set(obj.keys)==keys,Data(canonical.utf8)==line else{throw AgentStreamError.invalid}
        return AgentStreamFrame(seq:seq,kind:kind,text:text,bytes:bytes,digest:hash)
    }
}
final class AgentStreamNativeReceiver {
    private let binding:AgentStreamBinding
    private var line=Data(),accepted=Data(),seq=0,wire=0,terminal:String?,invalid=false,finished=false
    init(binding:AgentStreamBinding){self.binding=binding}
    private func poison(){line.removeAll();accepted.removeAll();terminal=nil;invalid=true}
    func feed(_ chunk:Data)throws->String?{
        guard !invalid,!finished else{throw AgentStreamError.invalid}
        do{
            guard chunk.count<=AgentStreamWire.maxFrame*AgentStreamWire.maxFrames-wire else{throw AgentStreamError.invalid}
            wire+=chunk.count;var partial:String?
            for byte in chunk{
                guard terminal==nil,line.count<AgentStreamWire.maxFrame else{throw AgentStreamError.invalid}
                line.append(byte)
                if byte==10{
                    let f=try AgentStreamWire.frame(line,binding:binding);line.removeAll(keepingCapacity:true)
                    guard f.seq==seq,(seq==0 ? f.kind=="started":f.kind != "started") else{throw AgentStreamError.invalid}
                    seq+=1
                    switch f.kind{
                    case "delta":
                        guard let text=f.text,accepted.count+text.utf8.count<=AgentStreamWire.maxText else{throw AgentStreamError.invalid}
                        accepted.append(Data(text.utf8));partial=String(data:accepted,encoding:.utf8)
                    case "completed":
                        guard let text=String(data:accepted,encoding:.utf8),!text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
                              f.bytes==accepted.count,f.digest==AgentStreamWire.digest(accepted) else{throw AgentStreamError.invalid}
                        terminal=f.kind
                    case "failed","cancelled":accepted.removeAll();partial=nil;terminal=f.kind
                    default:break
                    }
                }
            }
            return partial
        }catch{poison();throw AgentStreamError.invalid}
    }
    func finish()throws->AgentStreamResult{
        guard !finished else{throw AgentStreamError.invalid};finished=true
        guard !invalid,line.isEmpty,let t=terminal else{poison();throw AgentStreamError.invalid}
        let result:AgentStreamResult
        if t=="completed",let text=String(data:accepted,encoding:.utf8){result = .completed(text)}
        else{result=t=="cancelled" ? .cancelled:.failed}
        accepted.removeAll();terminal=nil;return result
    }
    static func selfTest()->Bool{
        let id=String(repeating:"a",count:32),epoch=String(repeating:"b",count:32)
        guard let b=AgentStreamBinding(turnId:id,epoch:epoch) else{return false}
        func f(_ seq:Int,_ kind:String,_ extra:String="")->Data{
            Data("{\"version\":1,\"turnId\":\(AgentStreamWire.quote(id)),\"epoch\":\(AgentStreamWire.quote(epoch)),\"seq\":\(seq),\"kind\":\(AgentStreamWire.quote(kind))\(extra)}\n".utf8)
        }
        let text="Palm 🌴é";let d=Data(text.utf8);let end=f(2,"completed",",\"bytes\":"+String(d.count)+",\"sha256\":\""+AgentStreamWire.digest(d)+"\"")
        do{
            let r=Self(binding:b);_ = try r.feed(f(0,"started"))
            let delta=f(1,"delta",",\"text\":"+AgentStreamWire.quote(text))
            for byte in delta{_ = try r.feed(Data([byte]))}
            _ = try r.feed(end);guard try r.finish() == .completed(text) else{return false}
            let malformed=Self(binding:b);_ = try malformed.feed(f(0,"started"))
            do{_ = try malformed.feed(f(1,"delta",",\"text\":\"x\",\"text\":\"x\""));return false}catch{}
            let trailing=Self(binding:b);_ = try trailing.feed(f(0,"started"));_ = try trailing.feed(delta);_ = try trailing.feed(end)
            do{_ = try trailing.feed(Data([32]));return false}catch{}
            do{_ = try trailing.finish();return false}catch{}
            let request=try AgentStreamWire.request("a\n🌴",binding:b)
            return String(data:request,encoding:.utf8)?.contains("a\\n🌴")==true
        }catch{return false}
    }
}

// All launch, pipe IO, EOF and reaping occur off main. The process is fixed
// synthetic QA only. Cancel is a flag checked between bounded polls.
final class AgentStreamFixtureBridge {
    let binding:AgentStreamBinding
    private let node:String,script:String
    private let queue=DispatchQueue(label:"paradise.synthetic-stream")
    private let lock=NSLock()
    private var started=false,cancelled=false,scheduled=false,pending:String?,lastPublish:UInt64=0
    init(node:String,script:String,binding:AgentStreamBinding){self.node=node;self.script=script;self.binding=binding}
    private var stopped:Bool{lock.lock();defer{lock.unlock()};return cancelled}
    func cancel(){lock.lock();cancelled=true;pending=nil;lock.unlock()}
    private func publish(_ text:String,to callback:@escaping(String)->Void){
        lock.lock();guard !cancelled else{lock.unlock();return}
        pending=text;let now=DispatchTime.now().uptimeNanoseconds
        guard !scheduled,lastPublish==0 || now-lastPublish>=33_333_333 else{lock.unlock();return}
        scheduled=true;lastPublish=now;lock.unlock()
        DispatchQueue.main.async{[self] in
            lock.lock();let value=cancelled ? nil:pending;pending=nil;scheduled=false;lock.unlock()
            if let value=value{callback(value)}
        }
    }
    func start(approvedText:String,partial:@escaping(String)->Void,done:@escaping(AgentStreamResult)->Void)->Bool{
        lock.lock();guard !started,!cancelled else{lock.unlock();return false};started=true;lock.unlock()
        queue.async{[self] in
            let result=execute(approvedText,partial:partial)
            DispatchQueue.main.async{[self] in done(stopped ? .cancelled:result)}
        }
        return true
    }
    private func check(_ deadline:UInt64)throws{
        guard !stopped,DispatchTime.now().uptimeNanoseconds<deadline else{throw AgentStreamError.invalid}
    }
    private func nonblocking(_ fd:Int32)throws{
        let flags=fcntl(fd,F_GETFL,0);guard flags != -1,fcntl(fd,F_SETFL,flags | O_NONBLOCK) != -1 else{throw AgentStreamError.invalid}
    }
    private func wait(_ fd:Int32,_ events:Int16,deadline:UInt64)throws{
        while true{
            try check(deadline)
            var p=pollfd(fd:fd,events:events,revents:0)
            let n=Darwin.poll(&p,1,100)
            if n>0{guard (p.revents & Int16(POLLNVAL))==0 else{throw AgentStreamError.invalid};return}
            if n<0 && errno != EINTR{throw AgentStreamError.invalid}
        }
    }
    private func execute(_ text:String,partial:@escaping(String)->Void)->AgentStreamResult{
        let child=Process(),input=Pipe(),output=Pipe()
        var didLaunch=false
        let deadline=DispatchTime.now().uptimeNanoseconds+10_000_000_000
        defer{
            try? input.fileHandleForWriting.close();try? output.fileHandleForReading.close()
            if didLaunch{
                if child.isRunning{child.terminate();for _ in 0..<25{if !child.isRunning{break};usleep(10_000)}}
                // Only the owned Process started in this exact invocation.
                if child.isRunning{_ = Darwin.kill(child.processIdentifier,SIGKILL)}
                child.waitUntilExit()
            }
        }
        do{
            try check(deadline)
            let wire=try AgentStreamWire.request(text,binding:binding)
            child.executableURL=URL(fileURLWithPath:node);child.arguments=[script,"--turn",binding.turnId,binding.epoch]
            child.environment=["PATH":"/usr/bin:/bin"]
            child.standardInput=input;child.standardOutput=output;child.standardError=FileHandle.nullDevice
            try child.run();didLaunch=true
            try? input.fileHandleForReading.close();try? output.fileHandleForWriting.close()
            let w=input.fileHandleForWriting.fileDescriptor,r=output.fileHandleForReading.fileDescriptor
            guard fcntl(w,F_SETNOSIGPIPE,1) != -1 else{throw AgentStreamError.invalid}
            try nonblocking(w);try nonblocking(r)
            var offset=0
            while offset<wire.count{
                try wait(w,Int16(POLLOUT),deadline:deadline)
                let n=wire.withUnsafeBytes{Darwin.write(w,$0.baseAddress!.advanced(by:offset),wire.count-offset)}
                if n>0{offset+=n}else if n<0 && (errno==EAGAIN || errno==EINTR){continue}else{throw AgentStreamError.invalid}
            }
            try input.fileHandleForWriting.close()
            let receiver=AgentStreamNativeReceiver(binding:binding);var buffer=[UInt8](repeating:0,count:4096)
            while true{
                try wait(r,Int16(POLLIN | POLLHUP),deadline:deadline)
                let n=buffer.withUnsafeMutableBytes{Darwin.read(r,$0.baseAddress!,4096)}
                if n==0{break}
                if n<0{if errno==EAGAIN || errno==EINTR{continue};throw AgentStreamError.invalid}
                if let text=try receiver.feed(Data(buffer.prefix(n))){publish(text,to:partial)}
            }
            while child.isRunning{try check(deadline);usleep(10_000)}
            child.waitUntilExit();try check(deadline)
            guard child.terminationStatus==0 else{throw AgentStreamError.invalid}
            return try receiver.finish()
        }catch{return stopped ? .cancelled:.failed}
    }
}
#endif
