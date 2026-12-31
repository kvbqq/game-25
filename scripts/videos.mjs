// Run locally with a logged-in Supabase CLI. No media or credentials in the checkout.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createReadStream, existsSync, mkdirSync, readdirSync, renameSync, statSync} from 'node:fs'
import {open} from 'node:fs/promises'
import {join} from 'node:path'
import {homedir} from 'node:os'

const base=join(process.env.LOCALAPPDATA,'GAME25-video-tools')
const source=process.env.GAME25_VIDEO_DIR || join(homedir(),'Desktop','capcut export','GAME25')
const cache=join(base,'encoded')
const names={minority:'START-MNIEJSZOSC',market:'TARG',dictator:'DYKTATOR',race:'WYSCIG',mutiny:'BUNT'}
const project=process.env.GAME25_PROJECT_REF
if (!/^[a-z]{20}$/.test(project || '') || project==='piuiewafydqazztrvtgt') throw Error('Ustaw GAME25_PROJECT_REF własnego projektu.')
const bucket='game25-instructions'
const limit=50*1024*1024
const origin='https://'+project+'.supabase.co/storage/v1'
const cli=join(process.cwd(),'node_modules','.bin','supabase.cmd')
function tool(name,args){
  const path=join(base,'node_modules','@'+name+'-installer','win32-x64',name+'.exe')
  const result=spawnSync(existsSync(path)?path:name,args,{encoding:'utf8',windowsHide:true})
  if(result.status!==0)throw Error(name+' '+(result.stderr||result.error))
  return result.stdout
}
function probe(path){
  const info=JSON.parse(tool('ffprobe',['-v','error','-show_format','-show_streams','-of','json',path]))
  const video=info.streams.find(s=>s.codec_type==='video')
  const audio=info.streams.find(s=>s.codec_type==='audio')
  if(!audio||!video||!(+info.format.duration>0))throw Error('Brak obrazu, dźwięku lub czasu')
  return {video,audio,duration:+info.format.duration}
}
async function sha(file){
  const hash=createHash('sha256')
  for await (const data of createReadStream(file))hash.update(data)
  return hash.digest('hex')
}
async function prepare(key,path){
  const hash=await sha(path)
  const output=join(cache,key+'-'+hash+'-v1.mp4')
  const input=probe(path)
  const {video:v,audio:a}=input
  console.log(key,v.width,v.height,v.r_frame_rate,v.codec_name,v.pix_fmt,a.codec_name,input.duration,statSync(path).size)
  if(v.width*9!==v.height*16 || v.height<1080)throw Error('Wymagany obraz 16:9 minimum 1080p')
  if(!existsSync(output)){
    const tmp=output+'.part.mp4'
    const encode=['-v','error','-nostdin','-y','-i',path,'-map','0:v:0','-map','0:a:0','-map_metadata','-1',
      '-vf','fps=30,scale=1920:1080:flags=lanczos','-c:v','libx264','-preset','medium',
      '-pix_fmt','yuv420p','-g','60','-profile:v','high','-level:v','4.1','-maxrate','10M','-bufsize','20M']
    const copy=a.codec_name==='aac'&&a.profile==='LC'
    const finish=[...(copy?['-c:a','copy']:['-c:a','aac','-b:a','256k']),'-movflags','+faststart',tmp]
    tool('ffmpeg',[...encode,'-crf','18',...finish])
    if(statSync(tmp).size>limit){
      // Leave space for MP4 overhead and preserve the original narration.
      const rate=Math.floor(limit*8*.96/input.duration-(copy?Number(a.bit_rate)||320000:256000))
      if(rate<1200000)throw Error('Film za długi dla 50 MiB przy zachowaniu jakości 1080p: '+key)
      const passes=[...encode,'-b:v',String(rate),'-passlogfile',join(cache,key+'-pass')]
      tool('ffmpeg',[...passes,'-pass','1','-an','-f','null','-'])
      tool('ffmpeg',[...passes,'-pass','2',...finish])
      if(statSync(tmp).size>limit)throw Error('Przekroczony limit pliku: '+key)
    }
    tool('ffmpeg',['-v','error','-xerror','-i',tmp,'-f','null','-'])
    renameSync(tmp,output)
  }
  const {video,audio,duration}=probe(output)
  const file=await open(output)
  const {buffer}=await file.read(Buffer.alloc(1024),0,1024,0)
  await file.close()
  if(!buffer.includes('moov')||video.codec_name!=='h264'||video.pix_fmt!=='yuv420p'||video.width!==1920||
     video.height!==1080||video.r_frame_rate!=='30/1'||audio.codec_name!=='aac'||Math.abs(duration-input.duration)>0.15)
    throw Error('Niepoprawna kopia '+key)
  const size=statSync(output).size
  console.log('MP4',key,size,duration,audio.profile)
  return {key,output,size,duration:Math.round(duration*1000),path:key+'-'+await sha(output)+'.mp4'}
}
mkdirSync(cache,{recursive:true})
const videos=[]
for(const [key,name] of Object.entries(names)){
  const matches=readdirSync(source).filter(n=>n.toUpperCase()===name+'.MP4')
  if(matches.length>1)throw Error('Wiele wersji '+name)
  if(matches.length)videos.push(await prepare(key,join(source,matches[0])))
}
if(!videos.length)throw Error('Nie znaleziono plików MP4')
if(process.argv.includes('--prepare'))process.exit(0)

// Keep the CLI output in this process only. Neither keys nor input filenames are shell arguments.
function supabase(args) {
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "& $env:GAME25_CLI "+args+"; exit $LASTEXITCODE"],{
    env:{...process.env,GAME25_CLI:cli,GAME25_SQL:sql},windowsHide:true,encoding:'utf8'})
  if(result.status!==0)throw Error('Sprawdź logowanie Supabase CLI i połączenie z game25-dev')
  return JSON.parse(result.stdout)
}
let sql=''
if(videos.some(v=>v.size>limit))throw Error('Kopia przekracza 50 MiB. Sprawdź eksport. Limity nie zostały zmienione.')
const keys=supabase('projects api-keys --remote='+project+' -o json')
const key=keys.find(k=>k.name==='service_role')?.api_key
if(!key)throw Error('Brak klucza serwerowego w CLI')
const auth={apikey:key,Authorization:'Bearer '+key}
const url=origin+'/bucket/'+bucket
async function request(url,method,headers={},body){
  return fetch(url,{method,headers:{...auth,...headers},body,redirect:'error',signal:AbortSignal.timeout(90000)})
}
let response=await request(url,'GET')
if(response.status===404||response.status===400){
  const created=await request(origin+'/bucket','POST',{'Content-Type':'application/json'},
    JSON.stringify({id:bucket,name:bucket,public:true,file_size_limit:limit,allowed_mime_types:['video/mp4']}))
  if(!created.ok)throw Error('Utworzenie bucketu: '+created.status)
  response=await request(url,'GET')
}
if(!response.ok)throw Error('Storage '+response.status)
const info=await response.json()
if(!info.public||info.file_size_limit!==limit||info.allowed_mime_types?.join()!=='video/mp4')
  throw Error('Niezgodne ustawienia bucketu')
async function upload(video){
  const endpoint=new URL('https://'+project+'.storage.supabase.co/storage/v1/upload/resumable')
  const meta=Object.entries({bucketName:bucket,objectName:video.path,contentType:'video/mp4',cacheControl:'31536000'})
    .map(([k,v])=>k+' '+Buffer.from(v).toString('base64')).join(',')
  const tus={'Tus-Resumable':'1.0.0'}
  const start=await request(endpoint,'POST',{...tus,'Upload-Length':String(video.size),'Upload-Metadata':meta})
  if(!start.ok||!start.headers.get('Location'))throw Error('TUS '+start.status)
  const dest=new URL(start.headers.get('Location'),endpoint)
  if(dest.origin!==endpoint.origin && dest.origin!==new URL(origin).origin)throw Error('Nieznany host TUS')
  const file=await open(video.output)
  try{
    let offset=0
    for(let failures=0;offset<video.size;){
      const {buffer,bytesRead}=await file.read(Buffer.alloc(6*1024*1024),0,Math.min(video.size-offset,6*1024*1024),offset)
      if(!bytesRead)throw Error('Niepełny plik')
      const part=await request(dest,'PATCH',{...tus,'Upload-Offset':String(offset),'Content-Type':'application/offset+octet-stream'},buffer.subarray(0,bytesRead)).catch(()=>null)
      if(part?.ok){ offset+=bytesRead; continue }
      if(++failures>3)throw Error('TUS PATCH '+part?.status)
      await new Promise(resolve=>setTimeout(resolve,1500*failures))
      const check=await request(dest,'HEAD',tus)
      if(!check.ok||!check.headers.has('Upload-Offset'))throw Error('TUS HEAD '+check.status)
      offset=Number(check.headers.get('Upload-Offset'))
    }
  }finally{await file.close()}
}
for(const video of videos){
  const publicUrl=origin+'/object/public/'+bucket+'/'+video.path
  const existing=await fetch(publicUrl,{method:'HEAD'})
  if(!existing.ok){
    if(![400,404].includes(existing.status))throw Error('Storage HEAD '+existing.status)
    await upload(video)
    console.log('Przesłano',video.key)
  }else console.log('Istnieje',video.key)
  const verify=await fetch(publicUrl+'?check=1',{headers:{Range:'bytes=0-31'}})
  if(verify.status!==206||!verify.headers.get('Content-Range')?.endsWith('/'+video.size)||
     !Buffer.from(await verify.arrayBuffer()).includes('ftyp'))throw Error('Odczyt MP4 '+video.key+' '+verify.status)
}
if(!process.argv.includes('--upload-only')){
  // Only fixed module keys, digest names and verified integer durations enter the SQL.
  sql='insert into game25_private.film_catalog(module_code,object_name,duration_ms) values '+
    videos.map(v=>"('"+v.key+"','"+v.path+"',"+v.duration+")").join(',')+
    ' on conflict(module_code) do update set object_name=excluded.object_name,duration_ms=excluded.duration_ms'+
    ' where film_catalog.object_name is distinct from excluded.object_name returning module_code'
  const changes=supabase('db query --remote='+project+' --yes $env:GAME25_SQL')
  console.log('Zaktualizowano katalog:',changes.rows.map(r=>r.module_code).join(', ')||'bez zmian')
}
