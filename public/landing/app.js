const phone = document.querySelector(".phone");
const stage = document.querySelector("#stage");
const phoneSlot = document.querySelector("#phone-slot");
const stageSlot = document.querySelector("#stage-phone");
const statusLabel = document.querySelector("#status");
const info = document.querySelector("#call-info");
const line = document.querySelector("#line");
const keys = document.querySelector("#keys");
const actions = document.querySelector("#call-actions");
const change = document.querySelector("#change");
const answer = document.querySelector("#answer");
const preview = document.querySelector("#preview");
const motionButton = document.querySelector("#motion");
const perm = document.querySelector("#perm");
const mePip = document.querySelector("#me-pip");
const meCam = document.querySelector("#me-cam");
const marca = document.querySelector("#marca");
const tagTeste = document.querySelector("#tag-teste");
let camStream = null;
let wantsCam = null; // null = ainda nao perguntou; true/false = resposta

function stopCam() {
  if (camStream) camStream.getTracks().forEach(t => t.stop());
  camStream = null;
  if (meCam) meCam.srcObject = null;
  if (mePip) mePip.hidden = true;
}
function startCam() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false }).then(s => {
    if (phone.dataset.state !== "active") { s.getTracks().forEach(t => t.stop()); return; }
    camStream = s; meCam.srcObject = s; mePip.hidden = false;
  }).catch(() => { wantsCam = false; });
}
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let motionPaused = reducedMotion.matches;
try {
  const preference = localStorage.getItem("noel-motion");
  if (preference !== null) motionPaused = preference === "paused";
} catch {}
document.body.classList.toggle("motion-paused", motionPaused);
document.body.classList.toggle("motion-enabled", !motionPaused);
motionButton.setAttribute("aria-pressed", String(motionPaused));
motionButton.textContent = motionPaused ? "Ativar movimento" : "Pausar movimento";
const speech = window.speechSynthesis;
const greeting = "Ô, Renato, cê tá me escutando?";
const nextLine = "Aqui é o Papai Noel. Pera aí… deixa eu apoiar esse telefone.";
let finalLineTimer;
let speakerActive = false;
let returnFocus;

function stopAudio() {
  stopCam();
  if (marca) marca.hidden = true;
  if (tagTeste) tagTeste.hidden = true;
  if (perm) perm.hidden = true;
  if (speakerActive && speech) speech.cancel();
  speakerActive = false;
}

function speak(text) {
  if (!speech || !window.SpeechSynthesisUtterance) return;
  const voice = speech.getVoices().find(item => /^pt[-_]BR$/i.test(item.lang));
  if (!voice) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "pt-BR";
  utterance.voice = voice;
  utterance.rate = .89;
  utterance.pitch = .88;
  speakerActive = true;
  speech.speak(utterance);
}

function showCall(state, focusControl = true) {
  clearTimeout(finalLineTimer);
  stopAudio();
  phone.dataset.state = state;
  const ringing = state === "ring";
  const connected = state === "active";
  keys.hidden = !ringing;
  actions.hidden = ringing;
  line.hidden = !connected;
  statusLabel.textContent = ringing ? "CHAMADA DE VÍDEO" : connected ? "TESTE DA CHAMADA" : "CHAMADA ENCERRADA";
  info.textContent = ringing ? "chamando o Renato…" : "Polo Norte";
  change.textContent = connected ? "Encerrar" : "Repetir a prévia";
  if (connected) {
    line.textContent = greeting;
    speak(greeting);
    finalLineTimer = setTimeout(() => {
      line.textContent = nextLine;
      speak(nextLine);
    }, 5200);
  }
  if (focusControl) (ringing ? answer : change).focus({preventScroll:true});
}

function openStage(source) {
  if (stage.open) return;
  returnFocus = source;
  const origin = phone.getBoundingClientRect();
  phoneSlot.style.minHeight = phone.offsetHeight + "px";
  stageSlot.append(phone);
  stage.showModal();
  document.body.classList.add("modal-open");
  if (!document.body.classList.contains("motion-paused")) {
    const destination = phone.getBoundingClientRect();
    const startX = origin.left - destination.left;
    const startY = origin.top - destination.top;
    phone.animate([
      {
        transform: "translate(" + startX + "px, " + startY + "px) scale(" + origin.width / destination.width + ") rotate(7deg)",
        opacity: .65,
        transformOrigin: "top left"
      },
      { transform: "translate(0, 0) scale(1) rotate(0deg)", opacity: 1, transformOrigin: "top left" }
    ], { duration: 650, easing: "cubic-bezier(.2,.75,.2,1)" });
  }
}

// O teste abre a mesma tela da chamada de verdade (/teste): pede a camera, toca e mostra a crianca no quadrinho.
function abrirTeste() {
  if (window.alomPixel) window.alomPixel("ViewContent", { content_name: "Teste da chamada" });
  location.href = "/teste";
}
document.querySelectorAll("#preview, .plan-demo, .open-demo").forEach(button => button.addEventListener("click", abrirTeste));
answer.addEventListener("click", abrirTeste);
answer.addEventListener("click_antigo", () => {
  openStage(answer);
  if (wantsCam !== null || !perm) return showCall("active");
  // Primeira vez: explica e pede a camera antes de comecar.
  phone.dataset.state = "perm";
  keys.hidden = true;
  statusLabel.textContent = "CHAMADA DE VÍDEO";
  perm.hidden = false;
  document.querySelector("#perm-ok").focus({preventScroll:true});
});
document.querySelector("#perm-ok").addEventListener("click", () => { wantsCam = true; showCall("active"); });
document.querySelector("#perm-no").addEventListener("click", () => { wantsCam = false; showCall("active"); });
document.querySelector("#decline").addEventListener("click", event => {
  openStage(event.currentTarget);
  showCall("ended");
});
change.addEventListener("click", () => {
  showCall(phone.dataset.state === "active" ? "ended" : "ring");
});
document.querySelector("#close").addEventListener("click", () => stage.close());
stage.addEventListener("click", event => {
  if (event.target === stage) stage.close();
});
stage.addEventListener("close", () => {
  phoneSlot.append(phone);
  phoneSlot.style.minHeight = "";
  document.body.classList.remove("modal-open");
  showCall("ring", false);
  returnFocus?.focus({preventScroll:true});
});
window.addEventListener("pagehide", () => {
  clearTimeout(finalLineTimer);
  stopAudio();
});
if (speech) speech.getVoices();

motionButton.addEventListener("click", () => {
  const paused = document.body.classList.toggle("motion-paused");
  document.body.classList.toggle("motion-enabled", !paused);
  motionButton.setAttribute("aria-pressed", String(paused));
  motionButton.textContent = paused ? "Retomar movimento" : "Pausar movimento";
  try { localStorage.setItem("noel-motion", paused ? "paused" : "enabled"); } catch {}
});

if ("IntersectionObserver" in window) {
  document.body.classList.add("motion-ready");
  const revealObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add("visible");
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: .12 });
  document.querySelectorAll(".reveal").forEach(element => revealObserver.observe(element));
}
