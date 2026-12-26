import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import XLSX from 'xlsx';
import {
  H2H_FIXED_DT,
  H2H_MAX_SIM_STEPS,
  H2H_MIN_SPIN_MS,
  H2H_STOP_DURATION_MS,
  createPhysicsWorld,
  pickBallClosestToChute,
  stepPhysicsWorld,
} from './shared/h2h-physics.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

app.set('trust proxy', 1);
app.use(express.json({ limit: '20mb' }));

const VALID_VIEWS = [
  'blank',
  'challenge',
  'untangle',
  'headtohead',
  'smartchoice',
];

const VALID_CHALLENGE_SUBVIEWS = ['topics', 'question'];
const DEFAULT_EXCEL_NAME = 'Sức nước ngàn năm.xlsx';
const ROOM_ID_RE = /^\d{6}$/;
const ROOMS_STORE_PATH = path.join(__dirname, '.rooms-data.json');
const ROOMS_STORE_TMP_PATH = path.join(__dirname, '.rooms-data.json.tmp');

const rooms = new Map();
let saveRoomsTimer = null;
let defaultWorkbookTemplate = null;

function createInitialH2hBalls() {
  const balls = [];
  let id = 1;
  // 15 values from 100 to 1500, 2 balls each = 30 balls total (all uniform sky blue)
  for (let val = 100; val <= 1500; val += 100) {
    for (let copy = 0; copy < 2; copy += 1) {
      balls.push({
        id,
        value: val,
        colorIndex: 0,
      });
      id += 1;
    }
  }
  return balls;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function createEmptyState() {
  return {
    activeView: 'blank',
    excelFileName: null,
    importedAt: null,
    challengeTopics: [],
    questions: {
      challenge: [],
      untangle: [],
      headtohead: [],
      smartchoice: [],
    },
    challenge: {
      subView: 'topics',
      selectedTopicIndex: -1,
      selectedQuestionIndex: 0,
      selectedAnswer: null,
      revealed: false,
    },
    untangle: {
      selectedQuestionIndex: 0,
      questionVisible: false,
      timerRunning: false,
      timerStartedAt: null,
      timerEndsAt: null,
      revealed: false,
      answers: {
        player1: { option: null, timeMs: null },
        player2: { option: null, timeMs: null },
      },
    },
    headtohead: {
      subView: 'balls', // 'balls' | 'question'
      ballCage: {
        balls: createInitialH2hBalls(),
        phase: 'idle', // 'idle' | 'spinning' | 'stopping'
        isSpinning: false,
        unlockedPlayer: null, // null | 'player1' | 'player2'
        spinningBy: null, // null | 'player1' | 'player2' | 'controller'
        spinId: 0,
        spinSeed: 1,
        spinStartedAt: null,
        minSpinMs: H2H_MIN_SPIN_MS,
        stopRequestedAt: null,
        stopDurationMs: H2H_STOP_DURATION_MS,
        lastDrawnBall: null,
        revealedPlayer1: null,
        revealedPlayer2: null,
      },
      selectedQuestionIndex: 0,
      questionVisible: false,
      selectedAnswer: null,
      wrongAnswers: [],
      revealed: false,
      bellOpen: false,
      buzzerWinner: null,
      buzzedPlayers: [],
    },
    smartchoice: {
      selectedQuestionIndex: 0,
      currentLevel: 0, // 0..14 (1.000 -> 20.000)
      statuses: Array(15).fill('default'), // 'default' | 'correct' | 'wrong'
      questionVisible: false,
      selectedAnswer: null,
      wrongAnswers: [],
      timerRunning: false,
      timerStartedAt: null,
      timerEndsAt: null,
      revealed: false,
    },
    playerNames: {
      player1: 'Người chơi 1',
      player2: 'Người chơi 2',
    },
    scores: {
      player1: 0,
      player2: 0,
    },
    viewerGraphicsVisible: true,
    soundboard: {
      file: null,
      playing: false,
      loop: false,
      playId: 0,
    },
    selectedQuestionIndex: {
      challenge: 0,
      untangle: 0,
      headtohead: 0,
      smartchoice: 0,
    },
    updatedAt: Date.now(),
  };
}

function createInitialState() {
  const state = createEmptyState();
  if (defaultWorkbookTemplate) {
    state.questions = deepClone(defaultWorkbookTemplate.questions);
    state.challengeTopics = deepClone(defaultWorkbookTemplate.challengeTopics);
    state.excelFileName = defaultWorkbookTemplate.excelFileName;
    state.importedAt = defaultWorkbookTemplate.importedAt;
  }
  return state;
}

function generateUniqueRoomId() {
  for (let i = 0; i < 500; i += 1) {
    const candidate = String(crypto.randomInt(100000, 1000000));
    if (!rooms.has(candidate)) return candidate;
  }
  throw new Error('Không thể tạo mã phòng mới.');
}

function generatePlayerAuthPair() {
  const p1 = String(crypto.randomInt(1000, 10000));
  let p2 = String(crypto.randomInt(1000, 10000));
  while (p2 === p1) {
    p2 = String(crypto.randomInt(1000, 10000));
  }
  return { player1: p1, player2: p2 };
}

function serializeRooms() {
  const list = [];
  for (const room of rooms.values()) {
    list.push({
      id: room.id,
      auth: room.auth,
      state: room.state,
      audioPlaySeq: room.audioPlaySeq,
      createdAt: room.createdAt,
    });
  }
  return list;
}

function saveRoomsNow() {
  if (saveRoomsTimer) {
    clearTimeout(saveRoomsTimer);
    saveRoomsTimer = null;
  }
  try {
    const json = JSON.stringify({ version: 1, rooms: serializeRooms() });
    fs.writeFileSync(ROOMS_STORE_TMP_PATH, json, 'utf8');
    fs.renameSync(ROOMS_STORE_TMP_PATH, ROOMS_STORE_PATH);
  } catch (err) {
    console.warn('Could not persist rooms data:', err);
  }
}

function scheduleSaveRooms() {
  if (saveRoomsTimer) return;
  saveRoomsTimer = setTimeout(() => {
    saveRoomsTimer = null;
    saveRoomsNow();
  }, 150);
}

function sanitizeRestoredState(rawState) {
  const base = createEmptyState();
  const merged = {
    ...base,
    ...(rawState && typeof rawState === 'object' ? rawState : {}),
  };
  merged.questions = {
    challenge: Array.isArray(merged.questions?.challenge) ? merged.questions.challenge : [],
    untangle: Array.isArray(merged.questions?.untangle) ? merged.questions.untangle : [],
    headtohead: Array.isArray(merged.questions?.headtohead) ? merged.questions.headtohead : [],
    smartchoice: Array.isArray(merged.questions?.smartchoice) ? merged.questions.smartchoice : [],
  };
  merged.challengeTopics = Array.isArray(merged.challengeTopics) ? merged.challengeTopics : [];
  merged.challenge = { ...base.challenge, ...(merged.challenge || {}) };
  merged.untangle = { ...base.untangle, ...(merged.untangle || {}) };
  merged.untangle.timerRunning = false;
  merged.headtohead = { ...base.headtohead, ...(merged.headtohead || {}) };
  merged.headtohead.ballCage = {
    ...base.headtohead.ballCage,
    ...(merged.headtohead.ballCage || {}),
    phase: 'idle',
    isSpinning: false,
    spinningBy: null,
  };
  if (!Array.isArray(merged.headtohead.wrongAnswers)) {
    merged.headtohead.wrongAnswers = [];
  }
  merged.smartchoice = { ...base.smartchoice, ...(merged.smartchoice || {}) };
  merged.smartchoice.timerRunning = false;
  if (!Array.isArray(merged.smartchoice.wrongAnswers)) {
    merged.smartchoice.wrongAnswers = [];
  }
  if (!Array.isArray(merged.smartchoice.statuses) || merged.smartchoice.statuses.length !== 15) {
    merged.smartchoice.statuses = Array(15).fill('default');
  }
  merged.playerNames = { ...base.playerNames, ...(merged.playerNames || {}) };
  merged.scores = { ...base.scores, ...(merged.scores || {}) };
  merged.soundboard = { ...base.soundboard, ...(merged.soundboard || {}) };
  merged.selectedQuestionIndex = {
    ...base.selectedQuestionIndex,
    ...(merged.selectedQuestionIndex || {}),
  };
  return merged;
}

function loadRoomsFromDisk() {
  if (!fs.existsSync(ROOMS_STORE_PATH)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(ROOMS_STORE_PATH, 'utf8'));
    if (!raw || !Array.isArray(raw.rooms)) return;
    for (const item of raw.rooms) {
      if (!item || !ROOM_ID_RE.test(String(item.id || ''))) continue;
      const p1 = String(item.auth?.player1 || '');
      const p2 = String(item.auth?.player2 || '');
      if (!/^\d{4}$/.test(p1) || !/^\d{4}$/.test(p2)) continue;
      rooms.set(String(item.id), {
        id: String(item.id),
        auth: { player1: p1, player2: p2 },
        state: sanitizeRestoredState(item.state),
        audioPlaySeq: Number(item.audioPlaySeq) || 0,
        timers: { untangle: null, smartChoice: null, h2hSpin: null },
        clients: new Map(),
        createdAt: Number(item.createdAt) || Date.now(),
      });
    }
  } catch (err) {
    console.warn('Could not load persisted rooms:', err);
  }
}

function createRoom() {
  const id = generateUniqueRoomId();
  const auth = generatePlayerAuthPair();
  const room = {
    id,
    auth,
    state: createInitialState(),
    audioPlaySeq: 0,
    timers: { untangle: null, smartChoice: null, h2hSpin: null },
    clients: new Map(),
    createdAt: Date.now(),
  };
  rooms.set(id, room);
  saveRoomsNow();
  return room;
}

function stopH2hSpinTimer(room) {
  if (room.timers.h2hSpin) {
    clearTimeout(room.timers.h2hSpin);
    room.timers.h2hSpin = null;
  }
  room.state.headtohead.ballCage.isSpinning = false;
  room.state.headtohead.ballCage.phase = 'idle';
}

function resetH2hBallCage(room) {
  stopH2hSpinTimer(room);
  const cage = room.state.headtohead.ballCage;
  room.state.headtohead.ballCage = {
    balls: createInitialH2hBalls(),
    phase: 'idle',
    isSpinning: false,
    unlockedPlayer: null,
    spinningBy: null,
    spinId: cage.spinId + 1,
    spinSeed: 1,
    spinStartedAt: null,
    minSpinMs: H2H_MIN_SPIN_MS,
    stopRequestedAt: null,
    stopDurationMs: H2H_STOP_DURATION_MS,
    lastDrawnBall: null,
    revealedPlayer1: null,
    revealedPlayer2: null,
  };
}

function resetH2hQuestionState(room, keepIndex) {
  if (!keepIndex) {
    room.state.headtohead.selectedQuestionIndex = 0;
  }
  room.state.headtohead.questionVisible = false;
  room.state.headtohead.selectedAnswer = null;
  room.state.headtohead.wrongAnswers = [];
  room.state.headtohead.revealed = false;
  room.state.headtohead.bellOpen = false;
  room.state.headtohead.buzzerWinner = null;
  room.state.headtohead.buzzedPlayers = [];
}

function stopUntangleTimer(room) {
  if (room.timers.untangle) {
    clearTimeout(room.timers.untangle);
    room.timers.untangle = null;
  }
  room.state.untangle.timerRunning = false;
}

function resetUntangleRound(room) {
  stopUntangleTimer(room);
  room.state.untangle.questionVisible = false;
  room.state.untangle.timerStartedAt = null;
  room.state.untangle.timerEndsAt = null;
  room.state.untangle.revealed = false;
  room.state.untangle.answers = {
    player1: { option: null, timeMs: null },
    player2: { option: null, timeMs: null },
  };
}

function stopSmartChoiceTimer(room) {
  if (room.timers.smartChoice) {
    clearTimeout(room.timers.smartChoice);
    room.timers.smartChoice = null;
  }
  room.state.smartchoice.timerRunning = false;
}

function resetSmartChoiceQuestion(room) {
  stopSmartChoiceTimer(room);
  room.state.smartchoice.questionVisible = false;
  room.state.smartchoice.selectedAnswer = null;
  room.state.smartchoice.wrongAnswers = [];
  room.state.smartchoice.timerStartedAt = null;
  room.state.smartchoice.timerEndsAt = null;
  room.state.smartchoice.revealed = false;
}

function resetSmartChoiceAll(room) {
  resetSmartChoiceQuestion(room);
  room.state.smartchoice.selectedQuestionIndex = 0;
  room.state.smartchoice.currentLevel = 0;
  room.state.smartchoice.statuses = Array(15).fill('default');
}

function normalizeText(value) {
  return String(value ?? '').trim();
}

function normalizeSheetName(name) {
  return normalizeText(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function parseCorrectIndex(rawValue, optionCount) {
  const str = normalizeText(rawValue);
  const num = Number.parseInt(str, 10);
  if (!Number.isNaN(num) && num >= 1 && num <= optionCount) {
    return num;
  }
  const upper = str.toUpperCase();
  const map = { A: 1, B: 2, C: 3, D: 4 };
  if (map[upper] && map[upper] <= optionCount) {
    return map[upper];
  }
  return 1;
}

function getChallengeQuestionsForCurrentTopic(room) {
  const idx = room.state.challenge.selectedTopicIndex;
  if (idx >= 0 && idx < room.state.challengeTopics.length) {
    const topicName = room.state.challengeTopics[idx];
    return room.state.questions.challenge.filter((q) => q.topic === topicName);
  }
  return room.state.questions.challenge;
}

function parseWorkbookToData(workbook, fileName) {
  const parsed = {
    challenge: [],
    untangle: [],
    headtohead: [],
    smartchoice: [],
  };
  const topics = [];

  for (const sheetName of workbook.SheetNames) {
    const key = normalizeSheetName(sheetName);
    const ws = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    if (!rows.length) continue;

    if (key.includes('thach thuc')) {
      let currentTopic = '';
      rows.slice(1).forEach((row) => {
        const topic = normalizeText(row[0]);
        if (topic) {
          currentTopic = topic;
          if (!topics.includes(topic)) {
            topics.push(topic);
          }
        }
        const question = normalizeText(row[1]);
        if (!question) return;
        const options = [normalizeText(row[2]), normalizeText(row[3])];
        parsed.challenge.push({
          id: `challenge-${parsed.challenge.length + 1}`,
          topic: currentTopic || 'Chung',
          question,
          options,
          correctIndex: parseCorrectIndex(row[4], options.length),
          explanation: normalizeText(row[5]),
        });
      });
    } else if (key.includes('go roi')) {
      rows.slice(1).forEach((row) => {
        const question = normalizeText(row[0]);
        if (!question) return;
        const options = [
          normalizeText(row[1]),
          normalizeText(row[2]),
          normalizeText(row[3]),
        ];
        parsed.untangle.push({
          id: `untangle-${parsed.untangle.length + 1}`,
          topic: '',
          question,
          options,
          correctIndex: parseCorrectIndex(row[4], options.length),
          explanation: normalizeText(row[5]),
        });
      });
    } else if (key.includes('doi dau')) {
      rows.slice(1).forEach((row) => {
        const question = normalizeText(row[0]);
        if (!question) return;
        const options = [
          normalizeText(row[1]),
          normalizeText(row[2]),
          normalizeText(row[3]),
          normalizeText(row[4]),
        ];
        parsed.headtohead.push({
          id: `headtohead-${parsed.headtohead.length + 1}`,
          topic: '',
          question,
          options,
          correctIndex: parseCorrectIndex(row[5], options.length),
          explanation: normalizeText(row[6]),
        });
      });
    } else if (key.includes('lua chon thong minh')) {
      rows.slice(1).forEach((row) => {
        const question = normalizeText(row[0]);
        if (!question) return;
        const options = [
          normalizeText(row[1]),
          normalizeText(row[2]),
          normalizeText(row[3]),
        ];
        parsed.smartchoice.push({
          id: `smartchoice-${parsed.smartchoice.length + 1}`,
          topic: '',
          question,
          options,
          correctIndex: parseCorrectIndex(row[4], options.length),
          explanation: normalizeText(row[5]),
        });
      });
    }
  }

  return {
    questions: parsed,
    challengeTopics: topics.slice(0, 4),
    excelFileName: fileName,
    importedAt: new Date().toISOString(),
  };
}

function applyWorkbookToRoom(room, workbook, fileName) {
  const data = parseWorkbookToData(workbook, fileName);
  room.state.questions = data.questions;
  room.state.challengeTopics = data.challengeTopics;
  room.state.challenge = {
    subView: 'topics',
    selectedTopicIndex: -1,
    selectedQuestionIndex: 0,
    selectedAnswer: null,
    revealed: false,
  };
  room.state.untangle.selectedQuestionIndex = 0;
  resetUntangleRound(room);
  resetSmartChoiceAll(room);
  resetH2hBallCage(room);
  resetH2hQuestionState(room, false);
  room.state.selectedQuestionIndex = {
    challenge: 0,
    untangle: 0,
    headtohead: 0,
    smartchoice: 0,
  };
  room.state.excelFileName = data.excelFileName;
  room.state.importedAt = data.importedAt;
  room.state.updatedAt = Date.now();
}

// Cache default workbook once so creating new rooms is instant and independent
const defaultExcelPath = path.join(__dirname, DEFAULT_EXCEL_NAME);
if (fs.existsSync(defaultExcelPath)) {
  try {
    const wb = XLSX.readFile(defaultExcelPath);
    defaultWorkbookTemplate = parseWorkbookToData(wb, DEFAULT_EXCEL_NAME);
  } catch (err) {
    console.warn('Could not auto-load default Excel:', err);
  }
}

loadRoomsFromDisk();

const wss = new WebSocketServer({ server, path: '/ws' });

function getPresenceCounts(room) {
  const counts = {
    controller: 0,
    host: 0,
    player1: 0,
    player2: 0,
    viewer: 0,
  };
  for (const role of room.clients.values()) {
    if (Object.prototype.hasOwnProperty.call(counts, role)) {
      counts[role] += 1;
    }
  }
  return counts;
}

function buildPublicState(room, viewerRole) {
  const state = room.state;
  const payload = {
    roomId: room.id,
    activeView: state.activeView,
    excelFileName: state.excelFileName,
    importedAt: state.importedAt,
    defaultExcelAvailable: fs.existsSync(defaultExcelPath),
    defaultExcelName: DEFAULT_EXCEL_NAME,
    challengeTopics: state.challengeTopics,
    challenge: state.challenge,
    untangle: state.untangle,
    headtohead: state.headtohead,
    smartchoice: state.smartchoice,
    playerNames: state.playerNames,
    scores: state.scores,
    viewerGraphicsVisible: state.viewerGraphicsVisible,
    soundboard: state.soundboard,
    serverNow: Date.now(),
    counts: {
      challenge: state.questions.challenge.length,
      untangle: state.questions.untangle.length,
      headtohead: state.questions.headtohead.length,
      smartchoice: state.questions.smartchoice.length,
    },
    selectedQuestionIndex: state.selectedQuestionIndex,
    questions: state.questions,
    presence: getPresenceCounts(room),
    updatedAt: state.updatedAt,
  };
  // Only share player passwords with Controller
  if (viewerRole === 'controller') {
    payload.playerAuth = { ...room.auth };
  }
  return payload;
}

function broadcast(room, eventName, payload) {
  const message = JSON.stringify({ event: eventName, payload });
  for (const client of room.clients.keys()) {
    if (client.readyState === 1) {
      client.send(message);
    }
  }
}

function broadcastToNonControllers(room, eventName, payload) {
  const message = JSON.stringify({ event: eventName, payload });
  for (const [client, role] of room.clients.entries()) {
    if (client.readyState === 1 && role !== 'controller') {
      client.send(message);
    }
  }
}

function broadcastState(room) {
  const controllerMsg = JSON.stringify({
    event: 'state:updated',
    payload: buildPublicState(room, 'controller'),
  });
  const otherMsg = JSON.stringify({
    event: 'state:updated',
    payload: buildPublicState(room, 'viewer'),
  });
  for (const [client, role] of room.clients.entries()) {
    if (client.readyState === 1) {
      client.send(role === 'controller' ? controllerMsg : otherMsg);
    }
  }
  scheduleSaveRooms();
}

function extractRoomParams(req) {
  const roomId = normalizeText(
    req.query?.roomid || req.headers['x-room-id'] || req.body?.roomId
  );
  const role = normalizeText(
    req.query?.role || req.headers['x-role'] || req.body?.role
  ).toLowerCase();
  const auth = normalizeText(
    req.query?.auth || req.headers['x-room-auth'] || req.body?.auth
  );
  return { roomId, role, auth };
}

function requireRoom(req, res, next) {
  const { roomId, role, auth } = extractRoomParams(req);
  if (!ROOM_ID_RE.test(roomId)) {
    res.status(404).json({ error: 'Thiếu hoặc sai định dạng mã phòng (6 chữ số).' });
    return;
  }
  const room = rooms.get(roomId);
  if (!room) {
    res.status(404).json({ error: 'Không tìm thấy mã phòng này.' });
    return;
  }
  if (role === 'player1' || role === 'player2') {
    if (auth !== room.auth[role]) {
      res.status(403).json({ error: 'Mật khẩu người chơi không chính xác.' });
      return;
    }
  }
  req.room = room;
  req.roomRole = role || 'viewer';
  next();
}

wss.on('connection', (socket, req) => {
  let room = null;
  let role = 'viewer';
  let auth = '';

  try {
    const reqUrl = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const roomId = normalizeText(reqUrl.searchParams.get('roomid'));
    role = normalizeText(reqUrl.searchParams.get('role')).toLowerCase() || 'viewer';
    auth = normalizeText(reqUrl.searchParams.get('auth'));

    if (!ROOM_ID_RE.test(roomId) || !rooms.has(roomId)) {
      socket.send(
        JSON.stringify({
          event: 'room:error',
          payload: { code: 'ROOM_NOT_FOUND', error: 'Mã phòng không tồn tại.' },
        })
      );
      socket.close(4004, 'Room not found');
      return;
    }
    room = rooms.get(roomId);
    if (role === 'player1' || role === 'player2') {
      if (auth !== room.auth[role]) {
        socket.send(
          JSON.stringify({
            event: 'room:error',
            payload: { code: 'INVALID_AUTH', error: 'Mật khẩu người chơi không chính xác.' },
          })
        );
        socket.close(4001, 'Invalid player auth');
        return;
      }
    }
  } catch {
    socket.close(4000, 'Bad connection request');
    return;
  }

  room.clients.set(socket, role);
  socket.send(
    JSON.stringify({ event: 'state:init', payload: buildPublicState(room, role) })
  );
  broadcast(room, 'presence:updated', getPresenceCounts(room));

  socket.on('message', (raw) => {
    try {
      const data = JSON.parse(String(raw));
      if (!data || typeof data !== 'object') return;
      if (data.event === 'view:set' && VALID_VIEWS.includes(data.view)) {
        room.state.activeView = data.view;
        room.state.updatedAt = Date.now();
        broadcastState(room);
      } else if (data.event === 'state:request') {
        socket.send(
          JSON.stringify({ event: 'state:updated', payload: buildPublicState(room, role) })
        );
      }
    } catch {
      // Ignore malformed client payloads
    }
  });

  socket.on('close', () => {
    room.clients.delete(socket);
    broadcast(room, 'presence:updated', getPresenceCounts(room));
  });
});

// ============================================
// ROOM MANAGEMENT API
// ============================================
app.post('/api/rooms/create', (_req, res) => {
  try {
    const room = createRoom();
    res.json({
      roomId: room.id,
      auth: { ...room.auth },
      state: buildPublicState(room, 'controller'),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Không thể tạo phòng.',
    });
  }
});

app.post('/api/rooms/rejoin', (req, res) => {
  const roomId = normalizeText(req.body?.roomId).replace(/\D/g, '');
  if (!ROOM_ID_RE.test(roomId)) {
    res.status(400).json({ error: 'Vui lòng nhập mã phòng gồm đúng 6 chữ số.' });
    return;
  }
  const room = rooms.get(roomId);
  if (!room) {
    res.status(404).json({ error: 'Không tìm thấy phòng với mã ' + roomId + '.' });
    return;
  }
  res.json({
    roomId: room.id,
    auth: { ...room.auth },
    state: buildPublicState(room, 'controller'),
  });
});

app.get('/api/rooms/check', (req, res) => {
  const { roomId, role, auth } = extractRoomParams(req);
  if (!ROOM_ID_RE.test(roomId)) {
    res.status(404).json({ ok: false, error: 'Thiếu hoặc sai mã phòng (6 chữ số).' });
    return;
  }
  const room = rooms.get(roomId);
  if (!room) {
    res.status(404).json({ ok: false, error: 'Không tìm thấy phòng với mã ' + roomId + '.' });
    return;
  }
  if (role === 'player1' || role === 'player2') {
    if (auth !== room.auth[role]) {
      res.status(403).json({ ok: false, error: 'Mật khẩu người chơi không chính xác.' });
      return;
    }
  }
  res.json({ ok: true, roomId: room.id });
});

// ============================================
// ROOM-SCOPED GAME STATE & ROUND APIs
// ============================================
app.get('/api/state', requireRoom, (req, res) => {
  res.json(buildPublicState(req.room, req.roomRole));
});

app.post('/api/view', requireRoom, (req, res) => {
  const room = req.room;
  const view = normalizeText(req.body?.view);
  if (!VALID_VIEWS.includes(view)) {
    res.status(400).json({ error: 'View không hợp lệ.' });
    return;
  }
  room.state.activeView = view;
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/challenge/subview', requireRoom, (req, res) => {
  const room = req.room;
  const subView = normalizeText(req.body?.subView);
  if (!VALID_CHALLENGE_SUBVIEWS.includes(subView)) {
    res.status(400).json({ error: 'View con Thách thức không hợp lệ.' });
    return;
  }
  if (subView === 'question' && room.state.challenge.selectedTopicIndex < 0) {
    res.status(400).json({ error: 'Vui lòng chọn 1 chủ đề trước khi mở câu hỏi.' });
    return;
  }
  room.state.challenge.subView = subView;
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/score', requireRoom, (req, res) => {
  const room = req.room;
  const player = normalizeText(req.body?.player);
  const delta = Number(req.body?.delta);
  if (player !== 'player1' && player !== 'player2') {
    res.status(400).json({ error: 'Người chơi không hợp lệ.' });
    return;
  }
  if (!Number.isFinite(delta)) {
    res.status(400).json({ error: 'Giá trị điểm không hợp lệ.' });
    return;
  }
  room.state.scores[player] = Math.trunc((room.state.scores[player] || 0) + Math.trunc(delta));
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/score/steal', requireRoom, (req, res) => {
  const room = req.room;
  const thief = normalizeText(req.body?.thief);
  const rawAmount = Number(req.body?.amount);
  if (thief !== 'player1' && thief !== 'player2') {
    res.status(400).json({ error: 'Người chơi cướp điểm không hợp lệ.' });
    return;
  }
  if (!Number.isFinite(rawAmount) || Math.trunc(rawAmount) <= 0) {
    res.status(400).json({ error: 'Vui lòng nhập số điểm hợp lệ lớn hơn 0.' });
    return;
  }
  const amount = Math.trunc(rawAmount);
  const victim = thief === 'player1' ? 'player2' : 'player1';
  room.state.scores[thief] = Math.trunc((room.state.scores[thief] || 0) + amount);
  room.state.scores[victim] = Math.trunc((room.state.scores[victim] || 0) - amount);
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/score/set', requireRoom, (req, res) => {
  const room = req.room;
  const player = normalizeText(req.body?.player);
  const rawValue = Number(req.body?.value);
  if (player !== 'player1' && player !== 'player2') {
    res.status(400).json({ error: 'Người chơi không hợp lệ.' });
    return;
  }
  if (!Number.isFinite(rawValue)) {
    res.status(400).json({ error: 'Vui lòng nhập số điểm hợp lệ.' });
    return;
  }
  room.state.scores[player] = Math.trunc(rawValue);
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/players/names', requireRoom, (req, res) => {
  const room = req.room;
  const p1 = normalizeText(req.body?.player1).slice(0, 40) || 'Người chơi 1';
  const p2 = normalizeText(req.body?.player2).slice(0, 40) || 'Người chơi 2';
  room.state.playerNames = {
    player1: p1,
    player2: p2,
  };
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/viewer/graphics', requireRoom, (req, res) => {
  const room = req.room;
  room.state.viewerGraphicsVisible = Boolean(req.body?.visible);
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/untangle/show-question', requireRoom, (req, res) => {
  const room = req.room;
  const visible = Boolean(req.body?.visible);
  if (!room.state.questions.untangle.length) {
    res.status(400).json({ error: 'Chưa có câu hỏi cho phần Gỡ rối.' });
    return;
  }
  if (!visible) {
    resetUntangleRound(room);
  } else {
    room.state.untangle.questionVisible = true;
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/untangle/start-timer', requireRoom, (req, res) => {
  const room = req.room;
  if (!room.state.questions.untangle.length) {
    res.status(400).json({ error: 'Chưa có câu hỏi cho phần Gỡ rối.' });
    return;
  }
  if (!room.state.untangle.questionVisible) {
    res.status(400).json({ error: 'Vui lòng bấm "Hiện câu hỏi" trước khi bắt đầu 10 giây trả lời.' });
    return;
  }
  stopUntangleTimer(room);
  const now = Date.now();
  room.state.untangle.timerStartedAt = now;
  room.state.untangle.timerEndsAt = now + 10000;
  room.state.untangle.timerRunning = true;
  room.state.untangle.revealed = false;
  room.state.untangle.answers = {
    player1: { option: null, timeMs: null },
    player2: { option: null, timeMs: null },
  };
  room.state.updatedAt = now;

  room.timers.untangle = setTimeout(() => {
    room.timers.untangle = null;
    room.state.untangle.timerRunning = false;
    room.state.updatedAt = Date.now();
    broadcastState(room);
  }, 10000);

  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/untangle/reveal', requireRoom, (req, res) => {
  const room = req.room;
  const revealed = Boolean(req.body?.revealed);
  if (!room.state.untangle.questionVisible && revealed) {
    res.status(400).json({ error: 'Chưa hiển thị câu hỏi.' });
    return;
  }
  if (revealed && room.state.untangle.timerRunning) {
    stopUntangleTimer(room);
  }
  room.state.untangle.revealed = revealed;
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/untangle/next-question', requireRoom, (req, res) => {
  const room = req.room;
  const total = room.state.questions.untangle.length;
  if (!total) {
    res.status(400).json({ error: 'Chưa có câu hỏi cho phần Gỡ rối.' });
    return;
  }
  room.state.untangle.selectedQuestionIndex =
    (room.state.untangle.selectedQuestionIndex + 1) % total;
  resetUntangleRound(room);
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/untangle/answer', requireRoom, (req, res) => {
  const room = req.room;
  const player = normalizeText(req.body?.player);
  const option = Number(req.body?.option);
  if (player !== 'player1' && player !== 'player2') {
    res.status(400).json({ error: 'Người chơi không hợp lệ.' });
    return;
  }
  if ((req.roomRole === 'player1' || req.roomRole === 'player2') && req.roomRole !== player) {
    res.status(403).json({ error: 'Bạn không có quyền gửi đáp án cho người chơi khác.' });
    return;
  }
  if (option !== 1 && option !== 2 && option !== 3) {
    res.status(400).json({ error: 'Đáp án chỉ nhận A (1), B (2) hoặc C (3).' });
    return;
  }
  const now = Date.now();
  if (
    !room.state.untangle.timerRunning ||
    !room.state.untangle.timerStartedAt ||
    !room.state.untangle.timerEndsAt ||
    now > room.state.untangle.timerEndsAt
  ) {
    res.status(400).json({ error: 'Hiện đang khóa nút trả lời (chưa mở 10 giây hoặc đã hết giờ).' });
    return;
  }
  if (room.state.untangle.answers[player].option !== null) {
    res.status(400).json({ error: 'Bạn đã chốt đáp án cho câu hỏi này.' });
    return;
  }
  const elapsedMs = Math.max(0, Math.min(10000, now - room.state.untangle.timerStartedAt));
  room.state.untangle.answers[player] = {
    option,
    timeMs: elapsedMs,
  };
  room.state.updatedAt = now;
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

// ============================================
// VÒNG 4: LỰA CHỌN THÔNG MINH API
// ============================================
app.post('/api/smartchoice/show-question', requireRoom, (req, res) => {
  const room = req.room;
  const visible = Boolean(req.body?.visible);
  if (!room.state.questions.smartchoice.length && visible) {
    res.status(400).json({ error: 'Chưa có câu hỏi cho phần Lựa chọn thông minh.' });
    return;
  }
  if (!visible) {
    resetSmartChoiceQuestion(room);
  } else {
    room.state.smartchoice.questionVisible = true;
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/smartchoice/start-timer', requireRoom, (req, res) => {
  const room = req.room;
  if (!room.state.questions.smartchoice.length) {
    res.status(400).json({ error: 'Chưa có câu hỏi cho phần Lựa chọn thông minh.' });
    return;
  }
  if (!room.state.smartchoice.questionVisible) {
    res.status(400).json({ error: 'Vui lòng bấm "Hiện câu hỏi" trước khi bắt đầu 10 giây.' });
    return;
  }
  stopSmartChoiceTimer(room);
  const now = Date.now();
  room.state.smartchoice.timerStartedAt = now;
  room.state.smartchoice.timerEndsAt = now + 10000;
  room.state.smartchoice.timerRunning = true;
  room.state.smartchoice.revealed = false;
  room.state.updatedAt = now;

  room.timers.smartChoice = setTimeout(() => {
    room.timers.smartChoice = null;
    room.state.smartchoice.timerRunning = false;
    room.state.updatedAt = Date.now();
    broadcastState(room);
  }, 10000);

  broadcastState(room);
  const timerAudio = AUDIO_FILE_MAP.get('10s.mp3');
  if (timerAudio && fs.existsSync(timerAudio.filePath)) {
    room.audioPlaySeq += 1;
    broadcastToNonControllers(room, 'audio:play', {
      file: timerAudio.name,
      channel: 'sfx',
      loop: false,
      playId: room.audioPlaySeq,
    });
  }
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/smartchoice/judge', requireRoom, (req, res) => {
  const room = req.room;
  const result = normalizeText(req.body?.result);
  if (result !== 'correct' && result !== 'wrong' && result !== 'default') {
    res.status(400).json({ error: 'Kết quả không hợp lệ.' });
    return;
  }
  const lvl = Math.max(0, Math.min(14, room.state.smartchoice.currentLevel || 0));
  if (result !== 'default' && room.state.smartchoice.timerRunning) {
    stopSmartChoiceTimer(room);
  }
  room.state.smartchoice.statuses[lvl] = result;
  if (result === 'correct') {
    room.state.smartchoice.revealed = true;
  } else if (result === 'wrong') {
    const selected = room.state.smartchoice.selectedAnswer;
    if (!Array.isArray(room.state.smartchoice.wrongAnswers)) {
      room.state.smartchoice.wrongAnswers = [];
    }
    if (
      [1, 2, 3].includes(selected) &&
      !room.state.smartchoice.wrongAnswers.includes(selected)
    ) {
      room.state.smartchoice.wrongAnswers.push(selected);
    }
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/smartchoice/reveal', requireRoom, (req, res) => {
  const room = req.room;
  const revealed = Boolean(req.body?.revealed);
  if (revealed && !room.state.smartchoice.questionVisible) {
    res.status(400).json({ error: 'Chưa hiển thị câu hỏi.' });
    return;
  }
  if (revealed && room.state.smartchoice.timerRunning) {
    stopSmartChoiceTimer(room);
  }
  room.state.smartchoice.revealed = revealed;
  if (!revealed) {
    room.state.smartchoice.wrongAnswers = [];
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/smartchoice/next-question', requireRoom, (req, res) => {
  const room = req.room;
  const total = room.state.questions.smartchoice.length;
  if (!total) {
    res.status(400).json({ error: 'Chưa có câu hỏi cho phần Lựa chọn thông minh.' });
    return;
  }
  const curLvl = Math.max(0, Math.min(14, room.state.smartchoice.currentLevel || 0));
  if (room.state.smartchoice.statuses[curLvl] !== 'default') {
    if (curLvl < 14) {
      room.state.smartchoice.currentLevel = curLvl + 1;
    } else {
      room.state.smartchoice.currentLevel = 0;
      room.state.smartchoice.statuses = Array(15).fill('default');
    }
  }
  room.state.smartchoice.selectedQuestionIndex =
    (room.state.smartchoice.selectedQuestionIndex + 1) % total;
  room.state.selectedQuestionIndex.smartchoice = room.state.smartchoice.selectedQuestionIndex;
  resetSmartChoiceQuestion(room);
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/smartchoice/select-answer', requireRoom, (req, res) => {
  const room = req.room;
  const raw = req.body?.answer;
  if (raw === null || raw === undefined || raw === '') {
    room.state.smartchoice.selectedAnswer = null;
  } else {
    const num = Number(raw);
    if (![1, 2, 3].includes(num)) {
      res.status(400).json({ error: 'Đáp án chỉ nhận A (1), B (2) hoặc C (3).' });
      return;
    }
    room.state.smartchoice.selectedAnswer = num;
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/smartchoice/select-level', requireRoom, (req, res) => {
  const room = req.room;
  const lvl = Number(req.body?.level);
  if (!Number.isInteger(lvl) || lvl < 0 || lvl > 14) {
    res.status(400).json({ error: 'Mốc tiền không hợp lệ.' });
    return;
  }
  room.state.smartchoice.currentLevel = lvl;
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

// ============================================
// VÒNG 3: ĐỐI ĐẦU API
// ============================================
app.post('/api/h2h/subview', requireRoom, (req, res) => {
  const room = req.room;
  const subView = normalizeText(req.body?.subView);
  if (subView !== 'balls' && subView !== 'question') {
    res.status(400).json({ error: 'View con Đối đầu không hợp lệ.' });
    return;
  }
  room.state.headtohead.subView = subView;
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/spin', requireRoom, (req, res) => {
  const room = req.room;
  const cage = room.state.headtohead.ballCage;
  const actor = normalizeText(req.body?.actor) || 'controller';
  if ((req.roomRole === 'player1' || req.roomRole === 'player2') && req.roomRole !== actor) {
    res.status(403).json({ error: 'Bạn không có quyền quay thay người chơi khác.' });
    return;
  }
  if (actor === 'player1' || actor === 'player2') {
    if (cage.unlockedPlayer !== actor) {
      res.status(400).json({ error: 'Controller chưa mở quyền quay cho người chơi này.' });
      return;
    }
  }
  if (cage.phase !== 'idle' || cage.isSpinning) {
    res.status(400).json({ error: 'Lồng bóng đang quay.' });
    return;
  }
  if (!cage.balls.length) {
    res.status(400).json({ error: 'Lồng bóng đã hết bóng. Vui lòng bấm Reset lồng bóng.' });
    return;
  }
  stopH2hSpinTimer(room);
  const seed = crypto.randomInt(1, 2147483647);
  const now = Date.now();

  cage.phase = 'spinning';
  cage.isSpinning = true;
  cage.spinningBy = actor;
  cage.spinId += 1;
  cage.spinSeed = seed;
  cage.spinStartedAt = now;
  cage.minSpinMs = H2H_MIN_SPIN_MS;
  cage.stopRequestedAt = null;
  cage.stopDurationMs = H2H_STOP_DURATION_MS;
  cage.lastDrawnBall = null;
  room.state.updatedAt = now;

  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/stop', requireRoom, (req, res) => {
  const room = req.room;
  const cage = room.state.headtohead.ballCage;
  const actor = normalizeText(req.body?.actor) || 'controller';
  if ((req.roomRole === 'player1' || req.roomRole === 'player2') && req.roomRole !== actor) {
    res.status(403).json({ error: 'Bạn không có quyền dừng thay người chơi khác.' });
    return;
  }
  if (actor === 'player1' || actor === 'player2') {
    if (cage.unlockedPlayer !== actor) {
      res.status(400).json({ error: 'Bạn không có quyền dừng lượt quay này.' });
      return;
    }
  }
  if (cage.phase !== 'spinning' || !cage.spinStartedAt) {
    res.status(400).json({ error: 'Lồng bóng hiện chưa ở trạng thái quay.' });
    return;
  }
  const now = Date.now();
  const elapsedMs = now - cage.spinStartedAt;
  const minMs = cage.minSpinMs || H2H_MIN_SPIN_MS;
  if (elapsedMs < minMs) {
    const remainSec = Math.ceil((minMs - elapsedMs) / 1000);
    res.status(400).json({ error: `Cần quay tối thiểu 15 giây (còn ${remainSec} giây).` });
    return;
  }
  if (!cage.balls.length) {
    res.status(400).json({ error: 'Lồng bóng đã hết bóng.' });
    return;
  }

  const stopStep = Math.min(
    H2H_MAX_SIM_STEPS,
    Math.max(1, Math.floor(elapsedMs / 1000 / H2H_FIXED_DT))
  );
  const world = createPhysicsWorld(cage.balls, cage.spinSeed);
  for (let s = 0; s < stopStep; s += 1) {
    stepPhysicsWorld(world, 'spinning', stopStep, 0, false);
  }
  const pickedBall = pickBallClosestToChute(world, cage.balls);
  if (!pickedBall) {
    res.status(500).json({ error: 'Không thể chọn bóng.' });
    return;
  }

  const spinner = cage.spinningBy || actor;
  stopH2hSpinTimer(room);
  cage.phase = 'stopping';
  cage.isSpinning = true;
  cage.stopRequestedAt = now;
  cage.stopDurationMs = H2H_STOP_DURATION_MS;
  cage.lastDrawnBall = pickedBall;
  room.state.updatedAt = now;

  room.timers.h2hSpin = setTimeout(() => {
    room.timers.h2hSpin = null;
    cage.phase = 'idle';
    cage.isSpinning = false;
    cage.balls = cage.balls.filter((b) => b.id !== pickedBall.id);
    if (spinner === 'player1') {
      cage.revealedPlayer1 = pickedBall;
    } else if (spinner === 'player2') {
      cage.revealedPlayer2 = pickedBall;
    }
    cage.unlockedPlayer = null;
    cage.spinningBy = null;
    room.state.updatedAt = Date.now();
    broadcastState(room);
  }, cage.stopDurationMs);

  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/open-player', requireRoom, (req, res) => {
  const room = req.room;
  const player = normalizeText(req.body?.player);
  if (player !== 'player1' && player !== 'player2') {
    res.status(400).json({ error: 'Người chơi không hợp lệ.' });
    return;
  }
  const cage = room.state.headtohead.ballCage;
  if (cage.phase !== 'idle' || cage.isSpinning) {
    res.status(400).json({ error: 'Vui lòng chờ lồng bóng dừng hẳn rồi mới thay đổi quyền quay.' });
    return;
  }
  const explicitOpen = req.body?.open;
  const shouldOpen = typeof explicitOpen === 'boolean' ? explicitOpen : cage.unlockedPlayer !== player;
  cage.unlockedPlayer = shouldOpen ? player : null;
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/reset-cage', requireRoom, (req, res) => {
  const room = req.room;
  resetH2hBallCage(room);
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/show-question', requireRoom, (req, res) => {
  const room = req.room;
  const visible = Boolean(req.body?.visible);
  if (!room.state.questions.headtohead.length) {
    res.status(400).json({ error: 'Chưa có câu hỏi cho phần Đối đầu.' });
    return;
  }
  if (!visible) {
    resetH2hQuestionState(room, true);
  } else {
    room.state.headtohead.questionVisible = true;
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/next-question', requireRoom, (req, res) => {
  const room = req.room;
  const total = room.state.questions.headtohead.length;
  if (!total) {
    res.status(400).json({ error: 'Chưa có câu hỏi cho phần Đối đầu.' });
    return;
  }
  room.state.headtohead.selectedQuestionIndex =
    (room.state.headtohead.selectedQuestionIndex + 1) % total;
  resetH2hQuestionState(room, true);
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/select-answer', requireRoom, (req, res) => {
  const room = req.room;
  const raw = req.body?.answer;
  if (raw === null || raw === undefined || raw === '') {
    room.state.headtohead.selectedAnswer = null;
  } else {
    const num = Number(raw);
    if (![1, 2, 3, 4].includes(num)) {
      res.status(400).json({ error: 'Đáp án chỉ nhận 1, 2, 3 hoặc 4.' });
      return;
    }
    room.state.headtohead.selectedAnswer = num;
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/check-answer', requireRoom, (req, res) => {
  const room = req.room;
  const qList = room.state.questions.headtohead;
  if (!qList.length) {
    res.status(400).json({ error: 'Chưa có câu hỏi cho phần Đối đầu.' });
    return;
  }
  if (!room.state.headtohead.questionVisible) {
    res.status(400).json({ error: 'Chưa hiển thị câu hỏi.' });
    return;
  }
  const selected = room.state.headtohead.selectedAnswer;
  if (![1, 2, 3, 4].includes(selected)) {
    res.status(400).json({ error: 'Vui lòng chọn một đáp án trước.' });
    return;
  }
  const qIdx = Math.max(0, Math.min(room.state.headtohead.selectedQuestionIndex || 0, qList.length - 1));
  const currentQ = qList[qIdx];
  if (selected === currentQ.correctIndex) {
    room.state.headtohead.revealed = true;
    room.state.headtohead.bellOpen = false;
  } else {
    if (!Array.isArray(room.state.headtohead.wrongAnswers)) {
      room.state.headtohead.wrongAnswers = [];
    }
    if (!room.state.headtohead.wrongAnswers.includes(selected)) {
      room.state.headtohead.wrongAnswers.push(selected);
    }
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/reveal', requireRoom, (req, res) => {
  const room = req.room;
  const revealed = Boolean(req.body?.revealed);
  if (!room.state.headtohead.questionVisible && revealed) {
    res.status(400).json({ error: 'Chưa hiển thị câu hỏi.' });
    return;
  }
  room.state.headtohead.revealed = revealed;
  if (revealed) {
    room.state.headtohead.bellOpen = false;
  } else {
    room.state.headtohead.wrongAnswers = [];
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/bell', requireRoom, (req, res) => {
  const room = req.room;
  const action = normalizeText(req.body?.action);
  if (action === 'open') {
    room.state.headtohead.buzzerWinner = null;
    room.state.headtohead.bellOpen = true;
  } else if (action === 'lock') {
    room.state.headtohead.bellOpen = false;
  } else if (action === 'reset-open') {
    room.state.headtohead.buzzerWinner = null;
    room.state.headtohead.buzzedPlayers = [];
    room.state.headtohead.bellOpen = true;
  } else if (action === 'reset-lock') {
    room.state.headtohead.buzzerWinner = null;
    room.state.headtohead.buzzedPlayers = [];
    room.state.headtohead.bellOpen = false;
  } else {
    res.status(400).json({ error: 'Lệnh chuông không hợp lệ.' });
    return;
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/h2h/buzz', requireRoom, (req, res) => {
  const room = req.room;
  const player = normalizeText(req.body?.player);
  if (player !== 'player1' && player !== 'player2') {
    res.status(400).json({ error: 'Người chơi không hợp lệ.' });
    return;
  }
  if ((req.roomRole === 'player1' || req.roomRole === 'player2') && req.roomRole !== player) {
    res.status(403).json({ error: 'Bạn không có quyền bấm chuông thay người chơi khác.' });
    return;
  }
  if (!room.state.headtohead.bellOpen) {
    res.status(400).json({ error: 'Chuông hiện đang khóa.' });
    return;
  }
  if (room.state.headtohead.buzzerWinner !== null) {
    res.status(400).json({ error: 'Đã có người bấm chuông trước.' });
    return;
  }
  if (room.state.headtohead.buzzedPlayers.includes(player)) {
    res.status(400).json({ error: 'Bạn đã bấm chuông trước đó, cần Reset để bấm lại.' });
    return;
  }
  room.state.headtohead.buzzerWinner = player;
  room.state.headtohead.buzzedPlayers.push(player);
  room.state.headtohead.bellOpen = false;
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/challenge/topic-index', requireRoom, (req, res) => {
  const room = req.room;
  const rawIdx = Number(req.body?.topicIndex);
  if (Number.isNaN(rawIdx) || rawIdx < -1 || rawIdx >= room.state.challengeTopics.length) {
    res.status(400).json({ error: 'Chủ đề không hợp lệ.' });
    return;
  }
  room.state.challenge.selectedTopicIndex = rawIdx;
  if (rawIdx < 0) {
    room.state.challenge.subView = 'topics';
  }
  room.state.challenge.selectedQuestionIndex = 0;
  room.state.challenge.selectedAnswer = null;
  room.state.challenge.revealed = false;
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/challenge/question-index', requireRoom, (req, res) => {
  const room = req.room;
  const list = getChallengeQuestionsForCurrentTopic(room);
  const rawIdx = Number(req.body?.index);
  if (Number.isNaN(rawIdx) || rawIdx < 0) {
    res.status(400).json({ error: 'Chỉ số câu hỏi không hợp lệ.' });
    return;
  }
  room.state.challenge.selectedQuestionIndex = Math.min(rawIdx, Math.max(0, list.length - 1));
  room.state.challenge.selectedAnswer = null;
  room.state.challenge.revealed = false;
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/challenge/select-answer', requireRoom, (req, res) => {
  const room = req.room;
  const raw = req.body?.answer;
  if (raw === null || raw === undefined || raw === '') {
    room.state.challenge.selectedAnswer = null;
  } else {
    const num = Number(raw);
    if (num !== 1 && num !== 2) {
      res.status(400).json({ error: 'Đáp án chọn chỉ nhận 1 hoặc 2.' });
      return;
    }
    room.state.challenge.selectedAnswer = num;
  }
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/challenge/reveal', requireRoom, (req, res) => {
  const room = req.room;
  room.state.challenge.revealed = Boolean(req.body?.revealed);
  room.state.updatedAt = Date.now();
  broadcastState(room);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/import-excel', requireRoom, (req, res) => {
  const room = req.room;
  try {
    const fileName = normalizeText(req.body?.fileName) || 'bo-de.xlsx';
    const base64 = normalizeText(req.body?.base64);
    if (!base64) {
      res.status(400).json({ error: 'Thiếu dữ liệu file Excel.' });
      return;
    }
    const buffer = Buffer.from(base64, 'base64');
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const parsedData = parseWorkbookToData(workbook, fileName);
    const total =
      parsedData.questions.challenge.length +
      parsedData.questions.untangle.length +
      parsedData.questions.headtohead.length +
      parsedData.questions.smartchoice.length;
    if (total === 0) {
      res.status(400).json({
        error: 'Không tìm thấy câu hỏi ở các sheet: Thách thức, Gỡ rối, Đối đầu, Lựa chọn thông minh.',
      });
      return;
    }
    applyWorkbookToRoom(room, workbook, fileName);
    broadcastState(room);
    res.json(buildPublicState(room, req.roomRole));
  } catch (err) {
    res.status(400).json({
      error: `Không thể đọc file Excel: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
    });
  }
});

app.post('/api/load-default-excel', requireRoom, (req, res) => {
  const room = req.room;
  try {
    if (!fs.existsSync(defaultExcelPath)) {
      res.status(404).json({ error: `Không tìm thấy file ${DEFAULT_EXCEL_NAME}.` });
      return;
    }
    const workbook = XLSX.readFile(defaultExcelPath);
    applyWorkbookToRoom(room, workbook, DEFAULT_EXCEL_NAME);
    broadcastState(room);
    res.json(buildPublicState(room, req.roomRole));
  } catch (err) {
    res.status(500).json({
      error: `Không thể nạp file mặc định: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
    });
  }
});

app.get('/shared.css', (_req, res) => {
  res.sendFile(path.join(__dirname, 'shared', 'shared.css'));
});

app.get('/shared.js', (_req, res) => {
  res.sendFile(path.join(__dirname, 'shared', 'shared.js'));
});

app.get('/h2h-physics.mjs', (_req, res) => {
  res.type('application/javascript; charset=utf-8');
  res.sendFile(path.join(__dirname, 'shared', 'h2h-physics.mjs'));
});

app.get('/h2h-3d.mjs', (_req, res) => {
  res.type('application/javascript; charset=utf-8');
  res.sendFile(path.join(__dirname, 'shared', 'h2h-3d.mjs'));
});

const ALLOWED_AUDIO_FILES = [
  'CCTH-intro.mp3',
  'CCTH-Open.mp3',
  'CCTH-Phần-thi.mp3',
  'SNNN Intro.mp3',
  'SNNN Phần thi.mp3',
  'STV intro.mp3',
  'STV phần thi.mp3',
  'STV Credit.mp3',
  'Credit.mp3',
  'Nhạc-nền.mp3',
  '10s.mp3',
  'Đúng.mp3',
  'Sai.mp3',
];

const AUDIO_FILE_MAP = new Map(
  ALLOWED_AUDIO_FILES.map((name) => [
    name.normalize('NFC'),
    { name, filePath: path.join(__dirname, name) },
  ])
);

app.get('/audio/:filename', (req, res) => {
  const requested = String(req.params.filename || '').normalize('NFC');
  const entry = AUDIO_FILE_MAP.get(requested);
  if (!entry || !fs.existsSync(entry.filePath)) {
    res.status(404).json({ error: 'Không tìm thấy file âm thanh.' });
    return;
  }
  res.type('audio/mpeg');
  res.sendFile(entry.filePath);
});

app.post('/api/audio/play', requireRoom, (req, res) => {
  const room = req.room;
  const requested = String(req.body?.file || '').normalize('NFC');
  const entry = AUDIO_FILE_MAP.get(requested);
  if (!entry || !fs.existsSync(entry.filePath)) {
    res.status(400).json({ error: 'File âm thanh không hợp lệ.' });
    return;
  }
  const channel = req.body?.channel === 'sfx' ? 'sfx' : 'soundboard';
  const loop = channel === 'soundboard' && Boolean(req.body?.loop);
  room.audioPlaySeq += 1;
  const payload = {
    file: entry.name,
    channel,
    loop,
    playId: room.audioPlaySeq,
  };
  if (channel === 'soundboard') {
    room.state.soundboard = {
      file: entry.name,
      playing: true,
      loop,
      playId: room.audioPlaySeq,
    };
    room.state.updatedAt = Date.now();
    broadcastState(room);
  }
  broadcastToNonControllers(room, 'audio:play', payload);
  res.json(buildPublicState(room, req.roomRole));
});

app.post('/api/audio/stop', requireRoom, (req, res) => {
  const room = req.room;
  const rawChannel = String(req.body?.channel || 'soundboard');
  const channel =
    rawChannel === 'sfx' || rawChannel === 'all' ? rawChannel : 'soundboard';
  if (channel === 'soundboard' || channel === 'all') {
    room.state.soundboard = {
      file: null,
      playing: false,
      loop: false,
      playId: room.audioPlaySeq,
    };
    room.state.updatedAt = Date.now();
    broadcastState(room);
  }
  broadcastToNonControllers(room, 'audio:stop', { channel });
  res.json(buildPublicState(room, req.roomRole));
});

app.use('/vendor/three', express.static(path.join(__dirname, 'node_modules', 'three')));

const htmlPages = [
  'Controller.html',
  'Host.html',
  'Player1.html',
  'Player2.html',
  'Viewer.html',
];

const htmlPageMap = new Map(htmlPages.map((name) => [name.toLowerCase(), name]));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/pages/:page', (req, res) => {
  const requested = String(req.params.page || '').trim().toLowerCase();
  const matched = htmlPageMap.get(requested);
  if (!matched) {
    res.status(404).send('Không tìm thấy trang.');
    return;
  }
  res.sendFile(path.join(__dirname, matched));
});

for (const page of htmlPages) {
  app.get(`/${page}`, (_req, res) => {
    res.sendFile(path.join(__dirname, page));
  });
}

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });
}

startServer();
