(function () {
  'use strict';

  /* ============================================================
     Rules engine (pure, verified independently before wiring UI)
     ============================================================ */
  const EMPTY = 0, BLACK = 1, WHITE = 2;

  function makeBoard(n) {
    return Array.from({ length: n }, () => new Array(n).fill(EMPTY));
  }
  function cloneBoard(b) { return b.map(row => row.slice()); }
  function inBounds(n, x, y) { return x >= 0 && y >= 0 && x < n && y < n; }
  function neighbors(n, x, y) {
    const out = [];
    if (inBounds(n, x - 1, y)) out.push([x - 1, y]);
    if (inBounds(n, x + 1, y)) out.push([x + 1, y]);
    if (inBounds(n, x, y - 1)) out.push([x, y - 1]);
    if (inBounds(n, x, y + 1)) out.push([x, y + 1]);
    return out;
  }
  function getGroup(board, n, x, y) {
    const color = board[y][x];
    if (color === EMPTY) return null;
    const seen = new Set();
    const stack = [[x, y]];
    const group = [];
    const liberties = new Set();
    while (stack.length) {
      const [cx, cy] = stack.pop();
      const key = cx + ',' + cy;
      if (seen.has(key)) continue;
      seen.add(key);
      group.push([cx, cy]);
      for (const [nx, ny] of neighbors(n, cx, cy)) {
        const nc = board[ny][nx];
        if (nc === EMPTY) liberties.add(nx + ',' + ny);
        else if (nc === color) stack.push([nx, ny]);
      }
    }
    return { group, liberties };
  }
  function boardKey(board) { return board.map(r => r.join('')).join('/'); }

  function tryMove(board, n, x, y, color, seenStates) {
    if (!inBounds(n, x, y)) return { ok: false, reason: 'out-of-bounds' };
    if (board[y][x] !== EMPTY) return { ok: false, reason: 'occupied' };

    const next = cloneBoard(board);
    next[y][x] = color;
    const opponent = color === BLACK ? WHITE : BLACK;
    let captured = [];

    for (const [nx, ny] of neighbors(n, x, y)) {
      if (next[ny][nx] === opponent) {
        const g = getGroup(next, n, nx, ny);
        if (g && g.liberties.size === 0) {
          for (const [gx, gy] of g.group) {
            if (next[gy][gx] === opponent) {
              next[gy][gx] = EMPTY;
              captured.push([gx, gy]);
            }
          }
        }
      }
    }
    const dedupKey = new Set();
    captured = captured.filter(([cx, cy]) => {
      const k = cx + ',' + cy;
      if (dedupKey.has(k)) return false;
      dedupKey.add(k);
      return true;
    });

    const ownGroup = getGroup(next, n, x, y);
    if (ownGroup.liberties.size === 0 && captured.length === 0) {
      return { ok: false, reason: 'suicide' };
    }

    const key = boardKey(next);
    if (seenStates && seenStates.has(key)) {
      return { ok: false, reason: 'ko' };
    }

    return { ok: true, board: next, captured, key };
  }

  function territory(board, n) {
    const visited = Array.from({ length: n }, () => new Array(n).fill(false));
    let terrBlack = 0, terrWhite = 0;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (board[y][x] !== EMPTY || visited[y][x]) continue;
        const stack = [[x, y]];
        const region = [];
        const borders = new Set();
        visited[y][x] = true;
        while (stack.length) {
          const [cx, cy] = stack.pop();
          region.push([cx, cy]);
          for (const [nx, ny] of neighbors(n, cx, cy)) {
            const v = board[ny][nx];
            if (v === EMPTY) {
              if (!visited[ny][nx]) { visited[ny][nx] = true; stack.push([nx, ny]); }
            } else {
              borders.add(v);
            }
          }
        }
        if (borders.size === 1) {
          if (borders.has(BLACK)) terrBlack += region.length;
          else terrWhite += region.length;
        }
      }
    }
    return { terrBlack, terrWhite };
  }

  /* ============================================================
     Game state
     ============================================================ */
  const KOMI = 6.5;

  let mode = 'bot'; // 'bot' | 'friend'  (in bot mode, human is always BLACK, bot is WHITE)
  let size = 19;
  let board = makeBoard(size);
  let current = BLACK;
  let seenStates = new Set([boardKey(board)]);
  let capturedByBlack = 0; // stones black has captured (i.e. white stones removed)
  let capturedByWhite = 0;
  let consecutivePasses = 0;
  let lastMove = null;
  let gameOver = false;
  let history = []; // stack of full snapshots for undo
  let botThinking = false;

  function snapshot() {
    return {
      board: cloneBoard(board),
      current, capturedByBlack, capturedByWhite,
      consecutivePasses, lastMove, gameOver,
      seenStates: new Set(seenStates),
    };
  }
  function pushHistory() { history.push(snapshot()); }
  function restore(snap) {
    board = snap.board;
    current = snap.current;
    capturedByBlack = snap.capturedByBlack;
    capturedByWhite = snap.capturedByWhite;
    consecutivePasses = snap.consecutivePasses;
    lastMove = snap.lastMove;
    gameOver = snap.gameOver;
    seenStates = snap.seenStates;
  }

  function newGame(newSize) {
    size = newSize || size;
    board = makeBoard(size);
    current = BLACK;
    seenStates = new Set([boardKey(board)]);
    capturedByBlack = 0;
    capturedByWhite = 0;
    consecutivePasses = 0;
    lastMove = null;
    gameOver = false;
    history = [];
    botThinking = false;
    render();
    updatePanel();
  }

  function playAt(x, y) {
    if (gameOver) return;
    if (mode === 'bot' && current === WHITE && !botIsMoving) return; // block human clicks during bot turn
    const result = tryMove(board, size, x, y, current, seenStates);
    if (!result.ok) {
      flashHint(reasonText(result.reason));
      return;
    }
    pushHistory();
    board = result.board;
    seenStates.add(result.key);
    if (current === BLACK) capturedByBlack += result.captured.length;
    else capturedByWhite += result.captured.length;
    lastMove = { x, y };
    consecutivePasses = 0;
    playSound(result.captured.length > 0 ? 'capture' : 'place');
    current = current === BLACK ? WHITE : BLACK;
    render();
    updatePanel();
    maybeBotMove();
  }

  function reasonText(reason) {
    if (reason === 'occupied') return 'จุดนี้มีหมากอยู่แล้ว';
    if (reason === 'suicide') return 'เดินไม่ได้ หมากจะไร้ลมหายใจทันที';
    if (reason === 'ko') return 'เดินไม่ได้ ซ้ำสภาพกระดานเดิม (กติกา ko)';
    return 'เดินไม่ได้';
  }

  function pass() {
    if (gameOver) return;
    if (mode === 'bot' && current === WHITE && !botIsMoving) return;
    pushHistory();
    consecutivePasses += 1;
    lastMove = null;
    const passer = current;
    current = current === BLACK ? WHITE : BLACK;
    if (consecutivePasses >= 2) {
      endGame();
      return;
    } else {
      flashHint((passer === BLACK ? 'ดำ' : 'ขาว') + 'ผ่านตา');
    }
    render();
    updatePanel();
    maybeBotMove();
  }

  function undo() {
    if (history.length === 0) return;
    // In bot mode, undo a full round (human + bot) so it's always the human's turn again
    if (mode === 'bot') {
      let snap = history.pop();
      if (snap.current === WHITE && history.length > 0) {
        snap = history.pop();
      }
      restore(snap);
    } else {
      restore(history.pop());
    }
    render();
    updatePanel();
  }

  function resign() {
    if (gameOver) return;
    const loserColor = current;
    const winnerColor = current === BLACK ? WHITE : BLACK;
    gameOver = true;
    showResult('resign', winnerColor, resultDetailText(null, loserColor));
    updatePanel();
  }

  function endGame() {
    gameOver = true;
    const t = territory(board, size);
    let stonesBlack = 0, stonesWhite = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (board[y][x] === BLACK) stonesBlack++;
      else if (board[y][x] === WHITE) stonesWhite++;
    }
    const scoreBlack = stonesBlack + t.terrBlack;
    const scoreWhite = stonesWhite + t.terrWhite + KOMI;
    const winnerColor = scoreBlack > scoreWhite ? BLACK : WHITE;
    const scoreInfo = { scoreBlack, scoreWhite, terrBlack: t.terrBlack, terrWhite: t.terrWhite, stonesBlack, stonesWhite };
    showResult('score', winnerColor, resultDetailText(scoreInfo, null));
    updatePanel();
    render();
  }

  function resultDetailText(scoreInfo, resignedColor) {
    if (resignedColor !== null) {
      const loserName = resignedColor === BLACK ? 'ดำ' : 'ขาว';
      return loserName + 'ยอมแพ้กลางเกม';
    }
    const diff = Math.abs(scoreInfo.scoreBlack - scoreInfo.scoreWhite);
    return 'ดำ ' + scoreInfo.scoreBlack.toFixed(1) + ' แต้ม (พื้นที่ ' + scoreInfo.terrBlack + ' + หมาก ' + scoreInfo.stonesBlack + ')\n' +
      'ขาว ' + scoreInfo.scoreWhite.toFixed(1) + ' แต้ม (พื้นที่ ' + scoreInfo.terrWhite + ' + หมาก ' + scoreInfo.stonesWhite + ' + คอมมิ ' + KOMI + ')\n' +
      'ห่างกัน ' + diff.toFixed(1) + ' แต้ม';
  }

  function showResult(kind, winnerColor, detailText) {
    const winnerName = winnerColor === BLACK ? 'ดำ' : 'ขาว';
    let title, subtitle, icon;
    if (mode === 'bot') {
      const humanWon = winnerColor === BLACK;
      icon = humanWon ? '🏆' : '🏳️';
      title = humanWon ? 'คุณชนะ!' : 'คุณแพ้';
      if (kind === 'resign') {
        subtitle = humanWon ? 'บอทยอมแพ้ คุณเป็นฝ่ายชนะ' : 'คุณยอมแพ้ในตานี้';
      } else {
        subtitle = humanWon ? 'คุณเอาชนะบอทได้สำเร็จ' : 'บอทชนะไปในรอบนี้ ลองใหม่อีกครั้ง';
      }
    } else {
      icon = '🏆';
      title = 'จบเกม';
      subtitle = winnerName + 'เป็นฝ่ายชนะ';
    }
    loseIcon.textContent = icon;
    loseTitle.textContent = title;
    loseSubtitle.textContent = subtitle;
    loseDetail.textContent = detailText;
    showScreen('lose');
  }

  /* ============================================================
     Bot AI (heuristic, no external assets)
     ============================================================ */
  let botIsMoving = false;

  function maybeBotMove() {
    if (mode !== 'bot' || gameOver) return;
    if (current !== WHITE) return;
    botIsMoving = true;
    botThinking = true;
    flashHint('บอทกำลังคิด...', true);
    setTimeout(function () {
      botThinking = false;
      botIsMoving = false;
      botTakeTurn();
    }, 550 + Math.random() * 500);
  }

  function botTakeTurn() {
    if (gameOver || current !== WHITE) return;
    const urgentOnly = consecutivePasses === 1; // human just passed; only continue if there's real value
    const move = chooseBotMove(urgentOnly);
    botIsMoving = true;
    if (move) {
      playAt(move.x, move.y);
    } else {
      pass();
    }
    botIsMoving = false;
  }

  function chooseBotMove(urgentOnly) {
    const candidates = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (board[y][x] !== EMPTY) continue;
        const result = tryMove(board, size, x, y, WHITE, seenStates);
        if (!result.ok) continue;
        const captures = result.captured.length;
        if (urgentOnly && captures === 0) continue;
        if (captures === 0 && isSurroundedByOwnColor(x, y, WHITE)) continue; // avoid filling own eyes
        let score = captures * 25;
        score += Math.random() * 4;
        for (const [nx, ny] of neighbors(size, x, y)) {
          const c = board[ny][nx];
          if (c === WHITE) score += 1.2;
          else if (c === BLACK) score += 0.9;
        }
        candidates.push({ x, y, score });
      }
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);
    const topN = Math.min(5, candidates.length);
    const top = candidates.slice(0, topN);
    return top[Math.floor(Math.random() * top.length)];
  }

  function isSurroundedByOwnColor(x, y, color) {
    const ns = neighbors(size, x, y);
    if (ns.length === 0) return false;
    return ns.every(([nx, ny]) => board[ny][nx] === color);
  }

  /* ============================================================
     Canvas rendering
     ============================================================ */
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  let cellSize = 0, margin = 0, dpr = window.devicePixelRatio || 1;
  let hoverCell = null;

  function starPoints(n) {
    if (n === 19) {
      const pts = [3, 9, 15];
      const out = [];
      for (const y of pts) for (const x of pts) out.push([x, y]);
      return out;
    }
    if (n === 13) {
      const pts = [3, 6, 9];
      const out = [];
      for (const y of pts) for (const x of pts) out.push([x, y]);
      return out;
    }
    if (n === 9) {
      return [[2, 2], [2, 6], [6, 2], [6, 6], [4, 4]];
    }
    return [];
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0) return;
    const px = Math.round(rect.width * dpr);
    canvas.width = px;
    canvas.height = px;
    render();
  }

  function boardToPixel(x, y) {
    return [margin + x * cellSize, margin + y * cellSize];
  }

  function render() {
    const W = canvas.width;
    if (!W) return;
    margin = W * 0.055;
    cellSize = (W - margin * 2) / (size - 1);

    // wood background
    const grad = ctx.createLinearGradient(0, 0, W, W);
    grad.addColorStop(0, getVar('--wood-light'));
    grad.addColorStop(0.55, getVar('--wood-mid'));
    grad.addColorStop(1, getVar('--wood-dark'));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, W);

    // subtle grain lines
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.strokeStyle = '#3a2410';
    for (let i = 0; i < 26; i++) {
      const yy = (i / 26) * W + (Math.sin(i * 12.9) * 6);
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.bezierCurveTo(W * 0.3, yy + 8, W * 0.7, yy - 8, W, yy);
      ctx.lineWidth = 1 + (i % 3);
      ctx.stroke();
    }
    ctx.restore();

    // grid
    ctx.strokeStyle = 'rgba(40, 24, 8, 0.55)';
    ctx.lineWidth = Math.max(1, W * 0.0016);
    for (let i = 0; i < size; i++) {
      const [x0, y0] = boardToPixel(i, 0);
      const [x1, y1] = boardToPixel(i, size - 1);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      const [xx0, yy0] = boardToPixel(0, i);
      const [xx1, yy1] = boardToPixel(size - 1, i);
      ctx.beginPath(); ctx.moveTo(xx0, yy0); ctx.lineTo(xx1, yy1); ctx.stroke();
    }

    // outer border accent
    ctx.strokeStyle = 'rgba(40, 24, 8, 0.75)';
    ctx.lineWidth = Math.max(1.5, W * 0.0026);
    const [bx0, by0] = boardToPixel(0, 0);
    const [bx1, by1] = boardToPixel(size - 1, size - 1);
    ctx.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);

    // star points
    ctx.fillStyle = 'rgba(30, 18, 6, 0.8)';
    for (const [x, y] of starPoints(size)) {
      const [px, py] = boardToPixel(x, y);
      ctx.beginPath();
      ctx.arc(px, py, Math.max(2.4, cellSize * 0.07), 0, Math.PI * 2);
      ctx.fill();
    }

    // hover preview
    const humanTurnNow = !(mode === 'bot' && current === WHITE);
    if (hoverCell && !gameOver && humanTurnNow && board[hoverCell.y][hoverCell.x] === EMPTY) {
      drawStone(hoverCell.x, hoverCell.y, current, 0.38);
    }

    // stones
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (board[y][x] !== EMPTY) drawStone(x, y, board[y][x], 1);
      }
    }

    // last move marker
    if (lastMove) {
      const [px, py] = boardToPixel(lastMove.x, lastMove.y);
      ctx.beginPath();
      ctx.fillStyle = getVar('--seal-red');
      ctx.arc(px, py, Math.max(2.5, cellSize * 0.11), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawStone(x, y, color, alpha) {
    const [px, py] = boardToPixel(x, y);
    const r = cellSize * 0.46;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(px, py + r * 0.06, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.filter = 'blur(1px)';
    ctx.fill();
    ctx.filter = 'none';
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(
      px - r * 0.35, py - r * 0.4, r * 0.1,
      px, py, r
    );
    if (color === BLACK) {
      g.addColorStop(0, '#5c5c5c');
      g.addColorStop(0.5, '#181818');
      g.addColorStop(1, '#020202');
    } else {
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, '#eae4d6');
      g.addColorStop(1, '#c9c0aa');
    }
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }

  function getVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  /* ============================================================
     Input handling
     ============================================================ */
  function eventToCell(evt) {
    const rect = canvas.getBoundingClientRect();
    const clientX = evt.touches ? evt.touches[0].clientX : evt.clientX;
    const clientY = evt.touches ? evt.touches[0].clientY : evt.clientY;
    const cx = ((clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((clientY - rect.top) / rect.height) * canvas.height;
    const gx = Math.round((cx - margin) / cellSize);
    const gy = Math.round((cy - margin) / cellSize);
    if (gx < 0 || gy < 0 || gx >= size || gy >= size) return null;
    const [px, py] = boardToPixel(gx, gy);
    const dist = Math.hypot(cx - px, cy - py);
    if (dist > cellSize * 0.5) return null;
    return { x: gx, y: gy };
  }

  canvas.addEventListener('mousemove', (e) => {
    const cell = eventToCell(e);
    const changed = !cell !== !hoverCell || (cell && hoverCell && (cell.x !== hoverCell.x || cell.y !== hoverCell.y));
    hoverCell = cell;
    if (changed) render();
  });
  canvas.addEventListener('mouseleave', () => { hoverCell = null; render(); });
  canvas.addEventListener('click', (e) => {
    if (mode === 'bot' && current === WHITE) return;
    const cell = eventToCell(e);
    if (cell) playAt(cell.x, cell.y);
  });
  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (mode === 'bot' && current === WHITE) return;
    const cell = eventToCell(e);
    if (cell) playAt(cell.x, cell.y);
  }, { passive: false });

  window.addEventListener('resize', resizeCanvas);

  /* ============================================================
     UI wiring
     ============================================================ */
  const screenMenu = document.getElementById('screenMenu');
  const screenGame = document.getElementById('screenGame');
  const screenLose = document.getElementById('screenLose');

  const modeBotBtn = document.getElementById('modeBotBtn');
  const modeFriendBtn = document.getElementById('modeFriendBtn');
  const menuSizeButtons = document.getElementById('menuSizeButtons');
  const backBtn = document.getElementById('backBtn');
  const modeBadge = document.getElementById('modeBadge');

  const turnPlayer = document.getElementById('turnPlayer');
  const turnStoneIcon = document.getElementById('turnStoneIcon');
  const moveCount = document.getElementById('moveCount');
  const capturedByBlackEl = document.getElementById('capturedByBlack');
  const capturedByWhiteEl = document.getElementById('capturedByWhite');
  const hintEl = document.getElementById('hint');
  const sizeButtons = document.getElementById('sizeButtons');
  const muteBtn = document.getElementById('muteBtn');
  const muteIcon = document.getElementById('muteIcon');

  const loseIcon = document.getElementById('loseIcon');
  const loseTitle = document.getElementById('loseTitle');
  const loseSubtitle = document.getElementById('loseSubtitle');
  const loseDetail = document.getElementById('loseDetail');
  const playAgainBtn = document.getElementById('playAgainBtn');
  const loseMenuBtn = document.getElementById('loseMenuBtn');

  function showScreen(name) {
    screenMenu.classList.toggle('hidden', name !== 'menu');
    screenGame.classList.toggle('hidden', name !== 'game');
    screenLose.classList.toggle('hidden', name !== 'lose');
    if (name === 'game') {
      requestAnimationFrame(resizeCanvas);
    }
  }

  function startGame(selectedMode) {
    mode = selectedMode;
    modeBadge.textContent = mode === 'bot' ? '🤖 เล่นกับบอท' : '👥 เล่นกับเพื่อน';
    newGame(size);
    showScreen('game');
  }

  let hintTimer = null;
  function flashHint(msg, sticky) {
    hintEl.textContent = msg;
    hintEl.style.color = sticky ? '' : 'var(--seal-red)';
    clearTimeout(hintTimer);
    if (!sticky) {
      hintTimer = setTimeout(() => {
        hintEl.textContent = 'แตะหรือคลิกที่จุดตัดเพื่อวางหมาก';
        hintEl.style.color = '';
      }, 1600);
    }
  }

  function updatePanel() {
    const botTurn = mode === 'bot' && current === WHITE;
    turnPlayer.textContent = botTurn ? 'บอท (ขาว)' : (current === BLACK ? 'ดำ' : 'ขาว');
    turnStoneIcon.className = 'stone-icon ' + (current === BLACK ? 'black' : 'white');
    moveCount.textContent = history.length;
    capturedByBlackEl.textContent = capturedByBlack;
    capturedByWhiteEl.textContent = capturedByWhite;
    document.getElementById('passBtn').disabled = gameOver || botTurn;
    document.getElementById('undoBtn').disabled = history.length === 0 || botTurn;
    document.getElementById('resignBtn').disabled = gameOver || botTurn;
    if (!botTurn) {
      hintEl.textContent = 'แตะหรือคลิกที่จุดตัดเพื่อวางหมาก';
      hintEl.style.color = '';
    }
  }

  document.getElementById('passBtn').addEventListener('click', pass);
  document.getElementById('undoBtn').addEventListener('click', undo);
  document.getElementById('newBtn').addEventListener('click', () => newGame());
  document.getElementById('resignBtn').addEventListener('click', resign);

  sizeButtons.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-size]');
    if (!btn) return;
    [...sizeButtons.children].forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    [...menuSizeButtons.children].forEach(b => b.classList.toggle('active', b.dataset.size === btn.dataset.size));
    newGame(parseInt(btn.dataset.size, 10));
  });

  menuSizeButtons.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-size]');
    if (!btn) return;
    [...menuSizeButtons.children].forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    size = parseInt(btn.dataset.size, 10);
    [...sizeButtons.children].forEach(b => b.classList.toggle('active', b.dataset.size === btn.dataset.size));
  });

  muteBtn.addEventListener('click', () => {
    muted = !muted;
    muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    muteIcon.textContent = muted ? '🔇' : '🔊';
  });

  modeBotBtn.addEventListener('click', () => startGame('bot'));
  modeFriendBtn.addEventListener('click', () => startGame('friend'));
  backBtn.addEventListener('click', () => showScreen('menu'));

  playAgainBtn.addEventListener('click', () => {
    newGame(size);
    showScreen('game');
  });
  loseMenuBtn.addEventListener('click', () => showScreen('menu'));

  /* ============================================================
     Sound (synthesized, no external assets)
     ============================================================ */
  let audioCtx = null;
  let muted = false;
  function ensureAudio() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { audioCtx = null; }
    }
  }
  function playSound(kind) {
    if (muted) return;
    ensureAudio();
    if (!audioCtx) return;
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(kind === 'capture' ? 520 : 340, t0);
    osc.frequency.exponentialRampToValueAtTime(kind === 'capture' ? 200 : 140, t0 + 0.09);
    gain.gain.setValueAtTime(0.22, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + (kind === 'capture' ? 0.22 : 0.14));
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.25);
  }

  /* ============================================================
     Init
     ============================================================ */
  showScreen('menu');
  newGame(size);
})();
