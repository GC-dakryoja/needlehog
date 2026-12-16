const socket=io(),canvas=document.querySelector("#game"),ctx=canvas.getContext("2d");
const status=document.querySelector("#status"),setup=document.querySelector("#setup");
const onlineControls=document.querySelector("#onlineControls");
let mode="idle",onlineState=null,localState=null,keyMap=[{},{}],bindingStep=0;
const actions=[
 {id:"left",label:"왼쪽 이동"},{id:"right",label:"오른쪽 이동"},
 {id:"top",label:"상 공격"},{id:"middle",label:"중 공격"},
 {id:"bottom",label:"하 공격"},{id:"defend",label:"방어"}
];
const keyName=k=>k===" "?"Space":k.length===1?k.toUpperCase():k;
function renderKeyList(){
 const el=document.querySelector("#keylist");el.innerHTML="";
 for(let p=0;p<2;p++)for(const a of actions){
  const item=document.createElement("div");item.className="keyitem";
  const label=document.createElement("span");label.textContent="P"+(p+1)+" "+a.label;
  const val=document.createElement("b");val.textContent=keyMap[p][a.id]?keyName(keyMap[p][a.id]):"—";
  item.append(label,val);el.append(item);
 }
}
function beginBinding(){
 mode="binding";bindingStep=0;keyMap=[{},{}];setup.style.display="grid";renderKeyList();showBindingPrompt();
}
function showBindingPrompt(){
 const p=Math.floor(bindingStep/actions.length),a=actions[bindingStep%actions.length];
 document.querySelector("#prompt").textContent="P"+(p+1)+" "+a.label+" 키를 눌러줘. ("+(bindingStep+1)+"/12)";
}
function allAssignedKeys(){return Object.values(keyMap).flatMap(v=>Object.values(v));}
function onBindingKey(e){
 if(mode!=="binding")return;
 e.preventDefault();const key=e.key;
 if(key==="Escape"||key==="Tab"||key==="Shift"||key==="Control"||key==="Alt"||key==="Meta")return;
 if(allAssignedKeys().includes(key)){status.textContent="이미 사용 중인 키야. 다른 키를 눌러줘.";return;}
 const p=Math.floor(bindingStep/actions.length),a=actions[bindingStep%actions.length];
 keyMap[p][a.id]=key;bindingStep++;renderKeyList();
 if(bindingStep<12){showBindingPrompt();return;}
 setup.style.display="none";startLocalGame();
}
document.addEventListener("keydown",e=>{if(mode==="binding")onBindingKey(e);});
document.querySelector("#local").onclick=beginBinding;

function makeLocalPlayer(index){
 return {id:"p"+index,name:"P"+(index+1),x:index===0?-180:180,vx:0,score:0,
 facing:index===0?1:-1,defense:100,action:null,move:0};
}
function startLocalGame(){
 mode="local";onlineControls.style.display="none";
 localState={players:[makeLocalPlayer(0),makeLocalPlayer(1)],round:1,phase:"countdown",
 countdown:3,phaseAt:performance.now(),roundAt:performance.now(),knockbackLevel:1,winner:null};
 status.textContent="로컬 2인 경기 준비. 3초 후 시작!";
}
function localKeyDown(key){
 if(mode!=="local"||localState.phase!=="playing")return;
 localState.players.forEach((p,i)=>{
  const map=keyMap[i];
  if(key===map.left)p.move=-1;
  if(key===map.right)p.move=1;
  if(key===map.top||key===map.middle||key===map.bottom){
   p.action={type:"attack",height:key===map.top?"top":key===map.middle?"middle":"bottom",at:performance.now()};
  }
  if(key===map.defend)p.action={type:"defend",height:"any",at:performance.now()};
 });
}
function localKeyUp(key){
 if(mode!=="local")return;
 localState?.players.forEach((p,i)=>{
  if(key===keyMap[i].left&&p.move===-1)p.move=0;
  if(key===keyMap[i].right&&p.move===1)p.move=0;
 });
}
document.addEventListener("keydown",e=>{if(mode==="local"&&!e.repeat){localKeyDown(e.key);}});
document.addEventListener("keyup",e=>localKeyUp(e.key));

function endLocalRound(loser){
 const s=localState;if(s.phase!=="playing")return;
 const winner=s.players.find(p=>p!==loser);winner.score++;s.winner=winner.name;
 s.phase=winner.score>=3?"matchOver":"roundOver";s.phaseAt=performance.now();
 status.textContent=winner.name+" 라운드 승리!";
}
function resetLocalRound(){
 const s=localState;s.round++;
 s.players.forEach((p,i)=>{p.x=i===0?-180:180;p.vx=0;p.move=0;p.action=null;p.defense=100;p.facing=i===0?1:-1;});
 s.phase="countdown";s.countdown=3;s.phaseAt=performance.now();s.roundAt=performance.now();
 status.textContent="다음 라운드 준비!";
}
function updateLocal(now){
 const s=localState;
 if(!s)return;
 if(s.phase==="countdown"){
  const elapsed=Math.floor((now-s.phaseAt)/1000);
  s.countdown=Math.max(0,3-elapsed);
  if(elapsed>=3){s.phase="playing";s.roundAt=now;status.textContent="경기 시작!";}
  return;
 }
 if(s.phase==="roundOver"){
  if(now-s.phaseAt>1700)resetLocalRound();
  return;
 }
 if(s.phase!=="playing")return;

 s.knockbackLevel=1+Math.floor((now-s.roundAt)/20000);
 const [p1,p2]=s.players;
 for(const p of s.players){
  if(p.move!==0)p.facing=p.move>0?1:-1;
  p.vx+=p.move*0.55;
  p.x+=p.vx;
  p.vx*=0.88;
  if(p.defense<100)p.defense=Math.min(100,p.defense+0.35);
  if(p.x<=-390||p.x>=390){endLocalRound(p);return;}
 }

 // 한 번 누른 공격은 한 번만 판정하고, 렌더링 루프와 전투 판정을 분리한다.
 const fresh=a=>a&&now-a.at<=180;
 if(Math.abs(p1.x-p2.x)<155){
  const attackers=[p1,p2].filter(p=>p.action?.type==="attack"&&fresh(p.action));
  if(attackers.length===2){
   const same=p1.action.height===p2.action.height;
   const push=same?2.5:6*s.knockbackLevel;
   p1.vx-=push;p2.vx+=push;
   p1.action=null;p2.action=null;
  }else if(attackers.length===1){
   const attacker=attackers[0],defender=attacker===p1?p2:p1;
   const guarded=fresh(defender.action)&&defender.action.type==="defend"&&defender.defense>=20;
   if(guarded){
    defender.defense-=20;
    defender.vx+=defender===p1?-2:2;
    attacker.vx+=attacker===p1?-1:1;
    defender.action=null;
   }else{
    defender.vx+=(defender===p1?-1:1)*6*s.knockbackLevel;
   }
   attacker.action=null;
  }
 }
 for(const p of s.players)if(p.action&&now-p.action.at>180)p.action=null;
}
document.querySelector("#find").onclick=()=>{
 mode="online";localState=null;onlineControls.style.display="flex";
 socket.emit("queue",{name:document.querySelector("#name").value||"Player"});
 status.textContent="상대를 찾는 중…";
};
socket.on("queueStatus",()=>status.textContent="상대를 찾는 중…");
socket.on("matchFound",s=>{onlineState=s;mode="online";status.textContent="상대가 연결됐어. 준비!";});
socket.on("state",s=>{onlineState=s;});
socket.on("roundResult",r=>{status.textContent=r.matchOver?"경기 종료":"라운드 종료";});
socket.on("opponentLeft",()=>status.textContent="상대가 나가서 승리했어.");
function send(data){if(mode==="online"&&onlineState?.phase==="playing")socket.emit("input",data);}
document.querySelectorAll("[data-move]").forEach(b=>b.onclick=()=>send({move:Number(b.dataset.move)}));
document.querySelectorAll("[data-attack]").forEach(b=>b.onclick=()=>send({attack:b.dataset.attack}));
document.querySelectorAll("[data-defend]").forEach(b=>b.onclick=()=>send({defend:b.dataset.defend}));

function drawPlayer(p,xOffset){
 const x=480+p.x;
 ctx.fillStyle="#fff";ctx.fillRect(x-13,270,26,75);
 ctx.beginPath();ctx.arc(x,250,15,0,Math.PI*2);ctx.fill();
 ctx.fillStyle="#dbeafe";ctx.fillRect(x-17,349,34,5);
 ctx.fillStyle="#22c55e";ctx.fillRect(x-17,349,34*Math.max(0,p.defense/100),5);
}
function draw(){
 if(mode==="local")updateLocal(performance.now());
 const state=mode==="local"?localState:onlineState;
 ctx.clearRect(0,0,960,540);
 ctx.fillStyle="#4d8d50";ctx.fillRect(0,345,960,40);
 ctx.fillStyle="#a65e45";ctx.fillRect(0,385,960,155);
 ctx.fillStyle="#fff";ctx.fillRect(0,330,960,15);
 if(state){
  const [a,b]=state.players;
  document.querySelector("#left").textContent=a.name+" "+a.score;
  document.querySelector("#right").textContent=b.name+" "+b.score;
  document.querySelector("#round").textContent="ROUND "+state.round;
  state.players.forEach(p=>drawPlayer(p));
  if(state.phase==="countdown"||state.phase==="matchOver"||state.phase==="roundOver"){
   ctx.font="bold 54px sans-serif";ctx.textAlign="center";ctx.fillStyle="#fff";
   const label=state.phase==="countdown"?(state.countdown||"GO"):state.phase==="matchOver"?"MATCH OVER":"ROUND END";
   ctx.fillText(label,480,180);
  }
 }
 requestAnimationFrame(draw);
}
draw();