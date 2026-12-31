import { createHmac, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { driveObjects, driveStorage } from "@/db/schema";
import { decrypt, encrypt, parseKey, sha256 } from "./crypto";

export type Drive = { client:string; secret:string; refresh:string; folder:string; key:string };
const files="https://www.googleapis.com/drive/v3/files";
const upload="https://www.googleapis.com/upload/drive/v3/files";
const idPattern=/^[\w-]+$/;
const frame=3*1024*1024;
const plaintext=frame-28; // 12-byte IV and 16-byte authentication tag per frame
function wrappingKey(){
 const master=parseKey(process.env.STORAGE_MASTER_KEY||process.env.TOTP_ENCRYPTION_KEY||"", "Storage wrapping key");
 return createHmac("sha256",master).update("researchhub:drive-config:v1").digest();
}
export function sealDrive(config:Drive){
 return encrypt(JSON.stringify(config),wrappingKey()).toString("base64");
}
export async function driveConfig(staged=false){
 const [row]=await db.select().from(driveStorage).where(eq(driveStorage.id,1));
 if(!row||(!row.active&&!staged))return null;
 const config=JSON.parse(decrypt(Buffer.from(row.sealed,"base64"),wrappingKey()).toString()) as Drive;
 if(!idPattern.test(config.folder))throw Error("Invalid Drive folder");
 return config;
}
function derive(d:Drive,label:string){
 return createHmac("sha256",parseKey(d.key,"Drive encryption key")).update(label).digest();
}
let cached:{hash:string;token:string;until:number}|undefined;
async function bearer(d:Drive){
 const hash=sha256(d.refresh);
 if(cached?.hash===hash&&cached.until>Date.now())return cached.token;
 const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({client_id:d.client,client_secret:d.secret,refresh_token:d.refresh,grant_type:"refresh_token"}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error("Drive authorization failed ("+r.status+")");
 const t=await r.json();
 if(!t.access_token)throw Error("Drive authorization unavailable");
 cached={hash,token:t.access_token,until:Date.now()+1000*(Number(t.expires_in)-120)};
 return cached.token;
}
export class DriveFull extends Error {}
async function request(d:Drive,url:string,init:RequestInit={}){
 if(new URL(url).origin!=="https://www.googleapis.com")throw Error("Invalid Drive URL");
 for(let i=0;;i++){
 const r=await fetch(url,{...init,headers:{...init.headers,Authorization:"Bearer "+await bearer(d)},cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(45000)});
 if(r.ok||r.status===308)return r;
 const reason=(await r.json().catch(()=>null))?.error?.errors?.[0]?.reason;
 if(reason==="storageQuotaExceeded")throw new DriveFull("Google Drive storage is full");
 if(i===0&&r.status===401){cached=undefined;continue}
 if(i<3&&(r.status===429||reason==="rateLimitExceeded"||reason==="userRateLimitExceeded"||(!init.method&&r.status>=500))){
 await new Promise(r=>setTimeout(r,1000*2**i+Math.random()*500));continue;
 }
 throw Error("Google Drive request failed ("+r.status+")");
 }
}
export async function driveQuota(d:Drive){
 const {storageQuota:q}=await (await request(d,"https://www.googleapis.com/drive/v3/about?fields=storageQuota")).json();
 return {total:q.limit?Number(q.limit):null,used:Number(q.usage)};
}
export async function createFolder(d:Drive){
 const r=await request(d,files+"?fields=id",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"ResearchHub private storage",mimeType:"application/vnd.google-apps.folder"})});
 const {id}=await r.json();
 if(!id||!idPattern.test(id))throw Error("Drive folder creation failed");
 return id as string;
}
function metadata(d:Drive){return {name:randomUUID()+".rh",parents:[d.folder],mimeType:"application/octet-stream"}}
function fileUrl(id:string){
 if(!id||!idPattern.test(id))throw Error("Invalid Drive object");
 return files+"/"+id;
}
async function trash(d:Drive,id:string){
 await request(d,fileUrl(id),{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({trashed:true})});
}
async function remember(d:Drive,path:string,id:string,size:number){
 fileUrl(id);
 try{await db.insert(driveObjects).values({path,fileId:id,size})}
 catch(err){
 const [saved]=await db.select().from(driveObjects).where(eq(driveObjects.path,path));
 if(saved?.fileId===id)return;
 await trash(d,id);
 throw err;
 }
}
function encode(d:Drive,path:string,pos:number,data:Uint8Array){
 return encrypt(Buffer.from(data),derive(d,"file:"+path+":"+pos));
}
export async function writeDrive(d:Drive,path:string,data:Uint8Array){
 const boundary=randomUUID();
 const parts=[Buffer.from("--"+boundary+"\r\nContent-Type: application/json\r\n\r\n"+JSON.stringify(metadata(d))+"\r\n--"+boundary+"\r\nContent-Type: application/octet-stream\r\n\r\n")];
 for(let pos=0;pos<data.length;pos+=plaintext)parts.push(encode(d,path,pos,data.subarray(pos,pos+plaintext)));
 parts.push(Buffer.from("\r\n--"+boundary+"--\r\n"));
 const r=await request(d,upload+"?uploadType=multipart&fields=id",{method:"POST",headers:{"Content-Type":"multipart/related; boundary="+boundary},body:new Uint8Array(Buffer.concat(parts))});
 await remember(d,path,(await r.json()).id,data.length);
}
export async function readDrive(d:Drive,path:string){
 const [entry]=await db.select().from(driveObjects).where(eq(driveObjects.path,path));
 if(!entry)return null;
 const r=await request(d,fileUrl(entry.fileId)+"?alt=media");
 const size=entry.size+28*Math.ceil(entry.size/plaintext);
 if(Number(r.headers.get("content-length")??size)!==size)throw Error("Drive size mismatch");
 const bytes=Buffer.from(await r.arrayBuffer());
 if(bytes.length!==size)throw Error("Incomplete Drive object");
 const parts=[];
 for(let pos=0;pos<size;pos+=frame)parts.push(decrypt(bytes.subarray(pos,pos+frame),derive(d,"file:"+path+":"+pos/frame*plaintext)));
 return Buffer.concat(parts);
}
export async function removeDrive(d:Drive,path:string){
 const [entry]=await db.select().from(driveObjects).where(eq(driveObjects.path,path));
 if(!entry)return;
 await trash(d,entry.fileId);
 await db.delete(driveObjects).where(eq(driveObjects.fileId,entry.fileId));
}

// The browser receives an opaque upload ticket. Only the server sees the
// resumable session URL, encryption key and Google access token.
type Ticket={path:string;target:string;owner:string;url:string;expires:number;offset:number;size:number};
export async function startUpload(d:Drive,target:string,owner:string,size:number){
 const length=size+28*Math.ceil(size/plaintext);
 const r=await request(d,upload+"?uploadType=resumable&fields=id,size",{method:"POST",headers:{"Content-Type":"application/json","X-Upload-Content-Length":String(length)},body:JSON.stringify(metadata(d))});
 const url=r.headers.get("Location");
 if(!url||!url.startsWith(upload+"?"))throw Error("Missing Drive session");
 const path=target.slice(0,target.lastIndexOf("/")+1)+randomUUID()+target.slice(target.lastIndexOf("."));
 const t:Ticket={path,target,owner,url,expires:Date.now()+15*60000,offset:0,size};
 return {ticket:encrypt(JSON.stringify(t),derive(d,"upload")).toString("base64url"),chunk:plaintext};
}
export async function sendChunk(d:Drive,owner:string,ticket:string,req:Request){
 const secret=derive(d,"upload");
 let t:Ticket;
 try{t=JSON.parse(decrypt(Buffer.from(ticket,"base64url"),secret).toString())}catch{return new Response(null,{status:403})}
 if(t.owner!==owner||t.expires<Date.now())return new Response(null,{status:403});
 const length=Math.min(plaintext,t.size-t.offset);
 if(Number(req.headers.get("content-length"))!==length)return new Response(null,{status:400});
 const data=new Uint8Array(await req.arrayBuffer());
 if(data.length!==length)return new Response(null,{status:400});
 const body=encode(d,t.path,t.offset,data);
 const start=t.offset/plaintext*frame;
 const total=t.size+28*Math.ceil(t.size/plaintext);
 const end=start+body.length-1;
 const r=await request(d,t.url,{method:"PUT",headers:{"Content-Range":"bytes "+start+"-"+end+"/"+total},body:new Uint8Array(body)});
 if(r.status===308){
 if(end+1>=total||r.headers.get("range")!=="bytes=0-"+end)throw Error("Drive upload interrupted");
 t.offset+=length;
 return Response.json({ticket:encrypt(JSON.stringify(t),secret).toString("base64url")});
 }
 const result=await r.json();
 if(end+1!==total||Number(result.size)!==total)throw Error("Drive upload size mismatch");
 await remember(d,t.path,result.id,t.size);
 return Response.json({pathname:t.path});
}
