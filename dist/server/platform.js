// Shared request plumbing: request identity, security headers, abuse limits and PII-free logging.
// Every helper is a pure function of its arguments; there is no module-level mutable state.
const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const sha=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));

export const newRequestId=()=>crypto.randomUUID();
export const clientIp=r=>r.headers.get('cf-connecting-ip')||'unknown';

// Fixed-window counter kept in D1. The conditional UPSERT is a single statement, so parallel
// requests cannot both slip past the limit. Subjects (IP addresses, account ids) are stored hashed.
export async function allow(e,bucket,subject,limit,windowMs){
  if(!e.DB)return true;
  const start=Math.floor(Date.now()/windowMs)*windowMs;
  try{
    const r=await e.DB.prepare('INSERT INTO rate_limits(key,window_start,count) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.window_start=? THEN rate_limits.count+1 ELSE 1 END,window_start=? WHERE rate_limits.window_start<>? OR rate_limits.count<?').bind((await sha(bucket+'|'+subject)).slice(0,40),start,start,start,start,limit).run();
    return r.meta?.changes===1;
  }catch{return true}
}
export async function pruneRateLimits(e,keepMs=86400000){
  if(!e.DB)return;
  try{await e.DB.prepare('DELETE FROM rate_limits WHERE window_start<?').bind(Date.now()-keepMs).run()}catch{}
}

// Staff pages are never embedded. Guest pages must stay embeddable in Telegram Web (web.telegram.org).
const STAFF_PAGE=/^\/(operations|tables|settlement|reservations|launch|marketing|staff|staff-login)(\.html)?$/;
const CSP="default-src 'self'; script-src 'self' 'unsafe-inline' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; connect-src 'self' https://oauth.telegram.org; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'self' https://telegram.org https://*.telegram.org; frame-ancestors ";
// No Cross-Origin-Opener-Policy: the Telegram login widget needs window.opener for its popup.
export function secure(res,pathname,requestId){
  // 204/205/304 responses must be rebuilt without a body; 101 cannot be reconstructed at all.
  if(res.status===101)return res;
  const out=[204,205,304].includes(res.status)?new Response(null,res):new Response(res.body,res),h=out.headers;
  h.set('x-request-id',requestId);
  h.set('x-content-type-options','nosniff');
  h.set('referrer-policy','strict-origin-when-cross-origin');
  h.set('permissions-policy','geolocation=(self),camera=(),microphone=(),payment=()');
  if((h.get('content-type')||'').startsWith('text/html')){
    if(pathname==='/'||pathname==='/index.html'){
      h.set('cache-control','no-store, no-cache, max-age=0, must-revalidate');
      h.set('cloudflare-cdn-cache-control','no-store');
      h.set('pragma','no-cache');
      h.set('expires','0');
    }
    const staff=STAFF_PAGE.test(pathname);
    h.set('content-security-policy',CSP+(staff?"'none'":"'self' https://web.telegram.org https://*.telegram.org"));
    if(staff)h.set('x-frame-options','DENY');
  }
  return out;
}

// Structured log line. Callers pass the path only (never the query string or request body).
export function logLine(level,fields){
  try{console[level](JSON.stringify(fields))}catch{}
}
