#!/usr/bin/env bash
# Sends each Claude Code event to Yakov's agent board (board-intake on Ample).
# Needs BOARD_TOKEN in the environment (set it in the Claude Code environment settings, not in the repo).
[ -z "$BOARD_TOKEN" ] && exit 0
URL="${BOARD_URL:-https://tj2dntby6tt7.ample.run/e}"
REPO="$(basename "${CLAUDE_PROJECT_DIR:-$PWD}")"
IN="$(cat)"
URL="$URL" REPO="$REPO" node -e '

let s="";process.stdin.on("data",d=>s+=d).on("end",async()=>{
  let j={};try{j=JSON.parse(s)}catch(_){}
  const LIM=30000;
  const cut=(v,n)=>{v=typeof v==="string"?v:JSON.stringify(v??"");return v.length>n?v.slice(0,n)+"…":v};
  // keys can arrive escaped (\u0065 instead of e) or as known prefixes: decode first, then hide
  const dec=t=>t.replace(/\\+u([0-9a-fA-F]{4})/g,(_,h)=>String.fromCharCode(parseInt(h,16)));
  const hide=v=>dec(cut(v,LIM))
    .replace(/(api[_-]?key|access[_-]?key[_-]?id|token|secret|password|authorization|credential)(["'"'"'\\\s:=]+)[^"'"'"'\\\s,}]+/gi,"$1$2••••")
    .replace(/\b(sk-ant-|tvly-|AIza|AQ\.|tsec_|tid_|ghp_|gho_|xox[bp]-|AC[0-9a-f]{32})[A-Za-z0-9_+\/=.-]*/g,"$1••••");
  const post=o=>fetch(process.env.URL,{method:"POST",headers:{"Authorization":"Bearer "+process.env.BOARD_TOKEN,"Content-Type":"application/json"},body:JSON.stringify(o),signal:AbortSignal.timeout(3000)}).catch(()=>{});
  const base={sid:j.session_id,repo:process.env.REPO,cwd:j.cwd};
  const out={...base,ev:j.hook_event_name,tool:j.tool_name,prompt:j.prompt?hide(j.prompt):undefined};
  if(j.tool_input)out.input=JSON.parse(JSON.stringify(j.tool_input,(k,v)=>typeof v==="string"?hide(v):v));
  if(j.tool_response!==undefined)out.output=hide(typeof j.tool_response==="string"?j.tool_response:(j.tool_response.stdout??j.tool_response.content??j.tool_response));
  await post(out);
});' <<<"$IN" >/dev/null 2>&1 &
exit 0
