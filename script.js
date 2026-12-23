// ---------- 설정값 ----------
const GAME_SECONDS = 30; // 한 판 시간(초)
const HOLE_COUNT = 9; // 구멍 개수 (3×3)
const GOLDEN_CHANCE = 0.12; // 황금 두더지 확률
const SCORE_NORMAL = 10; // 일반 두더지 점수
const SCORE_GOLDEN = 30; // 황금 두더지 점수

// 두더지가 들고 나오는 스트레스 이름표
const STRESS_TAGS = [
  '퇴근전 회의',
  '야근',
  '잔소리',
  '월요병',
  '카드값',
  '눈치보기',
  '설거지',
  '빨래 산더미',
  '출근 지옥철',
  '알람 소리',
  '읽씹',
  '회의 또 회의',
  '상사 호출',
  '육아 전쟁',
  '시댁 방문',
];

// ---------- DOM 요소 ----------
const boardEl = document.querySelector('#board');
const holesEl = document.querySelector('#holes');
const hammerEl = document.querySelector('#hammer');
const scoreEl = document.querySelector('#score');
const comboEl = document.querySelector('#combo');
const comboBoxEl = document.querySelector('.hud-item.combo');
const timeEl = document.querySelector('#time');
const timeFillEl = document.querySelector('#timeFill');
const overlayEl = document.querySelector('#overlay');
const overlayEmojiEl = document.querySelector('#overlayEmoji');
const overlayTitleEl = document.querySelector('#overlayTitle');
const overlayTextEl = document.querySelector('#overlayText');
const overlayResultEl = document.querySelector('#overlayResult');
const startBtn = document.querySelector('#startBtn');
const soundBtn = document.querySelector('#soundBtn');
const bestLineEl = document.querySelector('#bestLine');

// ---------- 게임 상태 ----------
let playing = false; // 게임 진행 중인지
let score = 0; // 점수
let combo = 0; // 연속 성공 횟수
let bestCombo = 0; // 이번 판 최고 콤보
let hits = 0; // 맞힌 횟수
let sessionBest = 0; // 이 화면에서 연 최고 점수 (새로고침하면 초기화)
let timeLeft = GAME_SECONDS;
let spawnTimer = null; // 두더지 등장 타이머
let clockTimer = null; // 남은 시간 타이머
let soundOn = true;
let lastPointerAt = 0; // pointerdown/click 중복 방지용

// 구멍 상태 배열: { el, moleEl, tagEl, up, golden, hideTimer }
const holes = [];

// ---------- 구멍 9개 만들기 ----------
const createHoles = () => {
  for (let i = 0; i < HOLE_COUNT; i += 1) {
    // 게임 중일 때만 버튼 역할(role)을 붙인다. 시작 전 오버레이 아래에서는
    // 조작할 수 없는 컨트롤이 되지 않게 하기 위해서다.
    const holeEl = document.createElement('div');
    holeEl.className = 'hole';
    holeEl.dataset.label = `${i + 1}번 구멍`;
    holeEl.innerHTML = `
      <span class="mole">
        <span class="ear left"></span><span class="ear right"></span>
        <span class="body"></span>
        <span class="belly"></span>
        <span class="eye left"></span><span class="eye right"></span>
        <span class="nose"></span>
        <span class="teeth"></span>
        <span class="tag"></span>
      </span>`;
    holeEl.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      lastPointerAt = Date.now();
      swingHammerAt(event.clientX, event.clientY);
      hitHole(i);
    });
    // pointerdown 없이 click만 오는 환경(일부 보조기기 등)을 위한 폴백.
    // 방금 pointerdown으로 이미 때렸으면 중복 처리하지 않는다.
    holeEl.addEventListener('click', (event) => {
      if (Date.now() - lastPointerAt < 350) return;
      swingHammerAt(event.clientX, event.clientY);
      hitHole(i);
    });
    holeEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        const rect = holeEl.getBoundingClientRect();
        swingHammerAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
        hitHole(i);
      }
    });
    holesEl.append(holeEl);
    holes.push({
      el: holeEl,
      moleEl: holeEl.querySelector('.mole'),
      tagEl: holeEl.querySelector('.tag'),
      up: false,
      golden: false,
      hideTimer: null,
    });
  }
};

// ---------- 소리 (WebAudio로 합성, 파일 없음) ----------
let audioCtx = null;
const playBonk = (golden) => {
  if (!soundOn) return;
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    // 쾅! 하고 떨어지는 음정. 황금 두더지는 더 높고 반짝이게
    osc.frequency.setValueAtTime(golden ? 880 : 420, now);
    osc.frequency.exponentialRampToValueAtTime(golden ? 1320 : 90, now + 0.14);
    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  } catch {
    /* 소리가 안 되는 환경이면 조용히 넘어간다 */
  }
};

const playWhiff = () => {
  if (!soundOn || !audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(300, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.09);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  } catch {
    /* 무시 */
  }
};

// ---------- 망치 움직임 ----------
const moveHammer = (clientX, clientY) => {
  const rect = boardEl.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  hammerEl.style.setProperty('--hx', `${x - hammerEl.offsetWidth / 2}px`);
  hammerEl.style.setProperty('--hy', `${y - hammerEl.offsetHeight * 0.82}px`);
  hammerEl.style.transform = `translate(var(--hx), var(--hy)) rotate(28deg)`;
  hammerEl.classList.add('show');
};

const swingHammerAt = (clientX, clientY) => {
  moveHammer(clientX, clientY);
  hammerEl.classList.remove('swing');
  void hammerEl.offsetWidth; // 애니메이션 재시작을 위한 리플로우
  hammerEl.classList.add('swing');
};

boardEl.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'mouse') moveHammer(event.clientX, event.clientY);
});
boardEl.addEventListener('pointerleave', () =>
  hammerEl.classList.remove('show'),
);

// ---------- 화면 갱신 ----------
const renderHud = () => {
  scoreEl.textContent = score;
  comboEl.textContent = `×${combo}`;
  timeEl.textContent = Math.ceil(timeLeft);
  const ratio = Math.max(timeLeft / GAME_SECONDS, 0);
  timeFillEl.style.width = `${ratio * 100}%`;
  timeFillEl.classList.toggle('low', timeLeft <= 5);
};

// ---------- 두더지 등장/퇴장 ----------
// 시간이 지날수록(진행률 0→1) 더 빨리, 더 짧게 올라온다
const difficulty = () => 1 - timeLeft / GAME_SECONDS;

const popUp = () => {
  const empty = holes.filter((hole) => !hole.up);
  if (empty.length === 0) return;
  const hole = empty[Math.floor(Math.random() * empty.length)];

  hole.up = true;
  hole.golden = Math.random() < GOLDEN_CHANCE;
  hole.moleEl.classList.toggle('golden', hole.golden);
  hole.tagEl.textContent = hole.golden
    ? '황금 두더지!'
    : STRESS_TAGS[Math.floor(Math.random() * STRESS_TAGS.length)];
  hole.el.classList.remove('hit');
  hole.el.classList.add('up');

  const upMs = 1300 - difficulty() * 430 + Math.random() * 180;
  hole.hideTimer = setTimeout(() => sink(hole), upMs);
};

const sink = (hole) => {
  clearTimeout(hole.hideTimer);
  hole.up = false;
  hole.el.classList.remove('up');
};

const scheduleSpawn = () => {
  if (!playing) return;
  popUp();
  // 후반엔 가끔 두 마리 동시 등장
  if (difficulty() > 0.45 && Math.random() < 0.4) popUp();
  const nextMs = 720 - difficulty() * 340 + Math.random() * 160; // 약 720→380ms
  spawnTimer = setTimeout(scheduleSpawn, nextMs);
};

// ---------- 때리기 ----------
const burstFx = (hole, golden) => {
  const marks = golden ? ['✨', '⭐', '💛'] : ['💥', '⭐', '💫'];
  for (let i = 0; i < 5; i += 1) {
    const star = document.createElement('span');
    star.className = 'burst';
    star.textContent = marks[i % marks.length];
    star.style.setProperty('--dx', `${(Math.random() - 0.5) * 130}px`);
    star.style.setProperty('--dy', `${-30 - Math.random() * 70}px`);
    star.style.setProperty('--rot', `${(Math.random() - 0.5) * 160}deg`);
    hole.el.append(star);
    setTimeout(() => star.remove(), 600);
  }
};

const scorePop = (hole, points, golden) => {
  const pop = document.createElement('span');
  pop.className = `score-pop${golden ? ' golden' : ''}`;
  pop.textContent = `+${points}`;
  hole.el.append(pop);
  setTimeout(() => pop.remove(), 720);
};

const hitHole = (index) => {
  if (!playing) return;
  const hole = holes[index];

  if (!hole.up) {
    // 빈 구멍을 때리면 콤보 초기화
    combo = 0;
    playWhiff();
    renderHud();
    return;
  }

  const golden = hole.golden;
  sink(hole);
  hole.el.classList.add('hit');
  setTimeout(() => hole.el.classList.remove('hit'), 220);

  combo += 1;
  bestCombo = Math.max(bestCombo, combo);
  hits += 1;
  // 기본 점수 + 콤보 보너스 (5콤보부터 +1씩, 최대 +10)
  const bonus = Math.min(Math.max(combo - 4, 0), 10);
  const points = (golden ? SCORE_GOLDEN : SCORE_NORMAL) + bonus;
  score += points;

  burstFx(hole, golden);
  scorePop(hole, points, golden);
  playBonk(golden);
  navigator.vibrate?.(golden ? [30, 40, 30] : 25);

  boardEl.classList.remove('shake');
  void boardEl.offsetWidth;
  boardEl.classList.add('shake');

  comboBoxEl.classList.remove('hot');
  void comboBoxEl.offsetWidth;
  if (combo >= 5) comboBoxEl.classList.add('hot');

  renderHud();
};

// 키보드 1–9 로도 때릴 수 있게
window.addEventListener('keydown', (event) => {
  const n = Number(event.key);
  if (playing && n >= 1 && n <= HOLE_COUNT) {
    const rect = holes[n - 1].el.getBoundingClientRect();
    swingHammerAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
    hitHole(n - 1);
  }
});

// ---------- 게임 시작/종료 ----------
const startGame = () => {
  score = 0;
  combo = 0;
  bestCombo = 0;
  hits = 0;
  timeLeft = GAME_SECONDS;
  playing = true;

  holes.forEach((hole) => {
    sink(hole);
    hole.el.classList.remove('hit');
    hole.el.setAttribute('role', 'button');
    hole.el.tabIndex = 0;
    hole.el.setAttribute('aria-label', hole.el.dataset.label);
  });
  overlayEl.hidden = true;
  boardEl.classList.add('playing');
  renderHud();

  clearTimeout(spawnTimer);
  clearInterval(clockTimer);
  scheduleSpawn();

  let lastTick = performance.now();
  clockTimer = setInterval(() => {
    const now = performance.now();
    timeLeft -= (now - lastTick) / 1000;
    lastTick = now;
    if (timeLeft <= 0) {
      timeLeft = 0;
      renderHud();
      endGame();
      return;
    }
    renderHud();
  }, 100);
};

const resultMessage = () => {
  if (score >= 420) return '전설의 망치 손! 스트레스가 도망갔어요 🏆';
  if (score >= 300) return '속이 다 시원하죠? 오늘 하루 버틸 힘 충전 완료 💪';
  if (score >= 190)
    return '제법 부쉈어요. 남은 스트레스는 내일 또 부수면 돼요 🙂';
  if (score >= 90) return '몸풀기는 끝났어요. 한 판 더 가볼까요? 🔨';
  return '두더지들이 아직 기세등등해요. 다시 한 번 쾅! 😤';
};

const endGame = () => {
  playing = false;
  clearTimeout(spawnTimer);
  clearInterval(clockTimer);
  holes.forEach((hole) => {
    sink(hole);
    hole.el.removeAttribute('role');
    hole.el.removeAttribute('tabindex');
    hole.el.removeAttribute('aria-label');
  });
  boardEl.classList.remove('playing');
  hammerEl.classList.remove('show');
  navigator.vibrate?.([60, 60, 120]);

  sessionBest = Math.max(sessionBest, score);
  bestLineEl.hidden = false;
  bestLineEl.textContent = `이 화면 최고 점수 ${sessionBest}점`;

  overlayEmojiEl.textContent = score >= 300 ? '🏆' : '🔨';
  overlayTitleEl.innerHTML = `${score}점!`;
  overlayTextEl.innerHTML = `${hits}마리 부수고, 최고 콤보 ×${bestCombo}.`;
  overlayResultEl.hidden = false;
  overlayResultEl.textContent = resultMessage();
  startBtn.textContent = '한 판 더 부수기';
  overlayEl.hidden = false;
  startBtn.focus();
};

startBtn.addEventListener('click', startGame);

// ---------- 소리 켜기/끄기 ----------
soundBtn.addEventListener('click', () => {
  soundOn = !soundOn;
  soundBtn.textContent = soundOn ? '🔊' : '🔇';
  soundBtn.setAttribute('aria-pressed', String(soundOn));
  soundBtn.setAttribute(
    'aria-label',
    soundOn ? '소리 켜짐, 눌러서 끄기' : '소리 꺼짐, 눌러서 켜기',
  );
});

// 탭을 벗어나면 타이머가 밀리지 않게 남은 시간 계산은 실제 경과 기준(위 setInterval 참고)

// ---------- 초기화 ----------
createHoles();
renderHud();
