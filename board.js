// ===== إعدادات أساسية =====
const PEER_PREFIX = "teencall-board-"; // بادئة مختلفة عن مكالمات الصوت لتجنب التعارض
const params = new URLSearchParams(location.search);
const myUid = params.get("uid") || "";
const peerUid = params.get("peer") || "";

if (!myUid || !peerUid) {
  alert("خطأ: معرفات المستخدمين مفقودة في الرابط.");
  location.href = "../index.html";
}

// ===== تهيئة Canvas =====
const canvas = document.getElementById("boardCanvas");
const ctx = canvas.getContext("2d");
let isDrawing = false;
let currentTool = "pen";
let currentColor = "#1e293b";
let currentSize = 4;

function resizeCanvas() {
  const wrap = document.getElementById("canvasWrap");
  // حفظ المحتوى الحالي قبل تغيير الحجم
  const temp = document.createElement("canvas");
  temp.width = canvas.width; temp.height = canvas.height;
  temp.getContext("2d").drawImage(canvas, 0, 0);
  
  canvas.width = wrap.clientWidth;
  canvas.height = wrap.clientHeight;
  
  // استعادة المحتوى بعد التكبير/التصغير
  ctx.drawImage(temp, 0, 0, temp.width, temp.height, 0, 0, canvas.width, canvas.height);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}
window.addEventListener("resize", resizeCanvas);
resizeCanvas();

// ===== أدوات الواجهة =====
document.querySelectorAll(".tool-btn[data-tool]").forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll(".tool-btn[data-tool]").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    currentTool = btn.dataset.tool;
  };
});

document.querySelectorAll(".color-dot").forEach(dot => {
  dot.onclick = () => {
    document.querySelectorAll(".color-dot").forEach(d => d.classList.remove("active"));
    dot.classList.add("active");
    currentColor = dot.dataset.color;
    if (currentTool === "eraser") {
      document.querySelector('[data-tool="pen"]').click(); // العودة تلقائياً للقلم عند اختيار لون
    }
  };
});

const sizeSlider = document.getElementById("sizeSlider");
const sizeVal = document.getElementById("sizeVal");
sizeSlider.oninput = () => {
  currentSize = parseInt(sizeSlider.value);
  sizeVal.textContent = currentSize;
};

document.getElementById("clearBtn").onclick = () => {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  sendData({ type: "wipe" });
};

// ===== منطق الرسم المحلي =====
function getPos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / rect.width,   // نسبة مئوية للتوافق مع كل الشاشات
    y: (e.clientY - rect.top) / rect.height
  };
}

function drawPoint(pos, color, size, tool) {
  ctx.beginPath();
  if (tool === "eraser") {
    ctx.globalCompositeOperation = "destination-out";
    ctx.arc(pos.x * canvas.width, pos.y * canvas.height, size * 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  } else {
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.arc(pos.x * canvas.width, pos.y * canvas.height, size / 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawLine(from, to, color, size, tool) {
  ctx.beginPath();
  if (tool === "eraser") {
    ctx.globalCompositeOperation = "destination-out";
    ctx.moveTo(from.x * canvas.width, from.y * canvas.height);
    ctx.lineTo(to.x * canvas.width, to.y * canvas.height);
    ctx.lineWidth = size * 2;
    ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.moveTo(from.x * canvas.width, from.y * canvas.height);
    ctx.lineTo(to.x * canvas.width, to.y * canvas.height);
    ctx.stroke();
  }
}

let lastPos = null;

canvas.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  isDrawing = true;
  lastPos = getPos(e);
  drawPoint(lastPos, currentColor, currentSize, currentTool);
  sendData({ type: "start", pos: lastPos, color: currentColor, size: currentSize, tool: currentTool });
});

canvas.addEventListener("pointermove", (e) => {
  if (!isDrawing) return;
  e.preventDefault();
  const pos = getPos(e);
  drawLine(lastPos, pos, currentColor, currentSize, currentTool);
  sendData({ type: "move", from: lastPos, to: pos, color: currentColor, size: currentSize, tool: currentTool });
  lastPos = pos;
});

["pointerup", "pointercancel", "pointerleave"].forEach(evt => {
  canvas.addEventListener(evt, (e) => {
    if (!isDrawing) return;
    isDrawing = false;
    lastPos = null;
    sendData({ type: "end" });
  });
});

// أداة النص المبسطة: نقرة واحدة تفتح prompt
canvas.addEventListener("dblclick", (e) => {
  if (currentTool !== "text") return;
  const text = prompt("اكتب النص على السبورة:");
  if (!text) return;
  const pos = getPos(e);
  ctx.font = `${currentSize * 4}px Cairo`;
  ctx.fillStyle = currentColor;
  ctx.fillText(text, pos.x * canvas.width, pos.y * canvas.height);
  sendData({ type: "text", text, pos, color: currentColor, size: currentSize });
});

// ===== مزامنة PeerJS =====
let peer = null;
let conn = null;
const statusEl = document.getElementById("connStatus");

function setStatus(txt, cls) {
  statusEl.textContent = txt;
  statusEl.className = cls || "";
}

function initPeer() {
  peer = new Peer(PEER_PREFIX + myUid, { debug: 1 });
  
  peer.on("open", () => {
    // كمُضيف: نتصل بالطرف الآخر
    if (!params.has("caller")) connectAsHost();
  });
  
  // كمُستقبِل: ننتظر اتصالاً وارداً
  peer.on("connection", (c) => {
    setupConnection(c, true);
  });
  
  peer.on("error", (err) => {
    console.error("Peer error:", err);
    setStatus("فشل الاتصال: " + err.type, "error");
  });
}

function connectAsHost() {
  const c = peer.connect(PEER_PREFIX + peerUid, { reliable: true, metadata: { role: "host" } });
  setupConnection(c, false);
}

function setupConnection(connection, isIncoming) {
  conn = connection;
  
  conn.on("open", () => {
    setStatus(isIncoming ? "متصل ✅ (مستقبِل)" : "متصل ✅ (مضيف)", "connected");
    
    // إرسال لقطة أولية فارغة للتأكد من تزامن السياق
    if (!isIncoming) conn.send({ type: "init", w: canvas.width, h: canvas.height });
  });
  
  conn.on("data", (event) => applyRemoteEvent(event));
  
  conn.on("close", () => setStatus("انقطع الاتصال ❌", "error"));
  conn.on("error", (err) => setStatus("خطأ في القناة: " + err.message, "error"));
}

function sendData(obj) {
  if (conn && conn.open) conn.send(obj);
}

function applyRemoteEvent(ev) {
  switch (ev.type) {
    case "init": break; // تجاهل بسيط حالياً
    
    case "start":
      drawPoint(ev.pos, ev.color, ev.size, ev.tool);
      break;
      
    case "move":
      drawLine(ev.from, ev.to, ev.color, ev.size, ev.tool);
      break;
      
    case "end":
      break;
      
    case "wipe":
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      break;
      
    case "text":
      ctx.font = `${ev.size * 4}px Cairo`;
      ctx.fillStyle = ev.color;
      ctx.fillText(ev.text, ev.pos.x * canvas.width, ev.pos.y * canvas.height);
      break;
  }
}

// ===== الإغلاق والتنظيف =====
document.getElementById("closeBoard").onclick = () => {
  if (conn) conn.close();
  if (peer) peer.destroy();
  // العودة للتطبيق الرئيسي مع تمرير المعرفات للحفاظ على الجلسة
  location.href = `../index.html?returnFromBoard=1&uid=${myUid}&peer=${peerUid}`;
};

// منع سحب الصفحة أثناء الرسم على الجوال
document.body.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });

// بدء التشغيل
initPeer();
