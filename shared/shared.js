(function () {
  'use strict';

  // disableDevTools: block context menu and common DevTools shortcuts cleanly
  function disableDevTools() {
    document.addEventListener(
      'contextmenu',
      function (event) {
        event.preventDefault();
      },
      { capture: true }
    );

    document.addEventListener(
      'keydown',
      function (event) {
        const key = (event.key || '').toLowerCase();
        const ctrlOrMeta = event.ctrlKey || event.metaKey;

        if (event.key === 'F12' || event.keyCode === 123) {
          event.preventDefault();
          event.stopPropagation();
          return false;
        }

        if (ctrlOrMeta && event.shiftKey && (key === 'i' || key === 'j' || key === 'c' || key === 'k')) {
          event.preventDefault();
          event.stopPropagation();
          return false;
        }

        if (event.metaKey && event.altKey && (key === 'i' || key === 'j' || key === 'c' || key === 'u')) {
          event.preventDefault();
          event.stopPropagation();
          return false;
        }

        if (ctrlOrMeta && (key === 'u' || key === 's')) {
          event.preventDefault();
          event.stopPropagation();
          return false;
        }
      },
      { capture: true }
    );
    document.addEventListener(
      'selectstart',
      function (event) {
        if (document.body && !document.body.classList.contains('role-controller')) {
          event.preventDefault();
        }
      },
      { capture: true }
    );
  }

  disableDevTools();

  const VIEW_LIST = [
    { key: 'blank', label: 'Trống' },
    { key: 'challenge', label: 'Thách thức' },
    { key: 'untangle', label: 'Gỡ rối' },
    { key: 'headtohead', label: 'Đối đầu' },
    { key: 'smartchoice', label: 'Lựa chọn thông minh' },
  ];

  const VIEW_LABELS = {
    blank: 'Trống',
    challenge: 'Thách thức',
    untangle: 'Gỡ rối',
    headtohead: 'Đối đầu',
    smartchoice: 'Lựa chọn thông minh',
  };

  const NAV_PAGES = [
    { href: '/pages/Controller.html', label: 'Controller', role: 'controller' },
    { href: '/pages/Host.html', label: 'Host', role: 'host' },
    { href: '/pages/Player1.html', label: 'Player 1', role: 'player1' },
    { href: '/pages/Player2.html', label: 'Player 2', role: 'player2' },
    { href: '/pages/Viewer.html', label: 'Viewer', role: 'viewer' },
  ];

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  // Always format score with '.' every 3 digits (e.g., 0, 1.000, -1.000, 12.500)
  function formatScore(value) {
    const num = Math.trunc(Number(value) || 0);
    const sign = num < 0 ? '-' : '';
    const abs = Math.abs(num)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return sign + abs;
  }

  function getPlayerName(state, player) {
    const fallback = player === 'player2' ? 'Người chơi 2' : 'Người chơi 1';
    const names = state && state.playerNames;
    const raw = names && names[player];
    const trimmed = String(raw || '').trim();
    return trimmed || fallback;
  }

  let sfxAudio = null;
  function playSfx(fileName) {
    if (!fileName) return;
    try {
      if (sfxAudio) {
        sfxAudio.pause();
        sfxAudio.currentTime = 0;
      }
      sfxAudio = new Audio('/audio/' + encodeURIComponent(fileName));
      const p = sfxAudio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function () {});
      }
    } catch {
      // Ignore audio playback errors
    }
  }

  function getRoomParams() {
    try {
      const params = new URLSearchParams(window.location.search || '');
      const roomId = String(params.get('roomid') || '').trim();
      const auth = String(params.get('auth') || '').trim();
      return { roomId: roomId, auth: auth };
    } catch {
      return { roomId: '', auth: '' };
    }
  }

  function buildScreenUrl(href, roomId, playerAuth) {
    if (!roomId) return '';
    const base = String(href || '');
    const sep = base.indexOf('?') === -1 ? '?' : '&';
    const q = 'roomid=' + encodeURIComponent(roomId);
    if (base.indexOf('Player1.html') !== -1 && playerAuth && playerAuth.player1) {
      return base + sep + q + '&auth=' + encodeURIComponent(playerAuth.player1);
    }
    if (base.indexOf('Player2.html') !== -1 && playerAuth && playerAuth.player2) {
      return base + sep + q + '&auth=' + encodeURIComponent(playerAuth.player2);
    }
    return base + sep + q;
  }

  function showRoomLockScreen(message) {
    let overlay = document.getElementById('snnn-room-lock-overlay');
    if (!message) {
      if (overlay) overlay.remove();
      return;
    }
    if (!overlay) {
      overlay = createEl('div', 'room-lock-overlay');
      overlay.id = 'snnn-room-lock-overlay';
      const card = createEl('div', 'room-lock-card');
      card.appendChild(createEl('div', 'room-lock-title', 'Sức nước ngàn năm'));
      const msgEl = createEl('div', 'room-lock-message', message);
      msgEl.id = 'snnn-room-lock-message';
      card.appendChild(msgEl);
      overlay.appendChild(card);
      document.body.appendChild(overlay);
    } else {
      const msgEl = document.getElementById('snnn-room-lock-message');
      if (msgEl) msgEl.textContent = message;
    }
  }

  // Navigation links are rendered ONLY on Controller
  function renderNavGroup(container, currentRole, roomInfo) {
    if (!container || currentRole !== 'controller') return;
    container.textContent = '';
    const roomId = roomInfo && roomInfo.roomId ? String(roomInfo.roomId) : '';
    const playerAuth = (roomInfo && roomInfo.playerAuth) || null;
    NAV_PAGES.forEach(function (page) {
      if (!roomId) {
        const disabledBtn = createEl(
          'span',
          'nav-btn disabled' + (page.role === currentRole ? ' current' : ''),
          page.label
        );
        disabledBtn.setAttribute('aria-disabled', 'true');
        container.appendChild(disabledBtn);
        return;
      }
      const link = document.createElement('a');
      link.href = buildScreenUrl(page.href, roomId, playerAuth);
      link.className = 'nav-btn' + (page.role === currentRole ? ' current' : '');
      link.textContent = page.label;
      if (page.role !== 'controller') {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      container.appendChild(link);
    });
  }

  // Count visual wrapped lines accurately for any text node inside an element
  function countVisualLines(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = range.getClientRects();
    const tops = [];
    for (let i = 0; i < rects.length; i += 1) {
      const r = rects[i];
      if (r.width === 0 || r.height === 0) continue;
      let matched = false;
      for (let j = 0; j < tops.length; j += 1) {
        if (Math.abs(tops[j] - r.top) <= 4) {
          matched = true;
          break;
        }
      }
      if (!matched) tops.push(r.top);
    }
    return tops.length;
  }

  // Auto-shrink font size so text fits inside box within at most maxLines (default 5)
  function fitTextToBox(boxEl, textEl, options) {
    if (!boxEl || !textEl) return;
    const maxLines = (options && options.maxLines) || 5;
    const maxPx = (options && options.maxPx) || 40;
    const minPx = (options && options.minPx) || 10;
    const lineHeightRatio = (options && options.lineHeight) || 1.3;

    const style = window.getComputedStyle(boxEl);
    const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const borderY = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    const availH = boxEl.clientHeight - padY - borderY;

    if (availH <= 0 || boxEl.clientWidth <= 0) return;

    textEl.style.lineHeight = String(lineHeightRatio);

    let lo = minPx;
    let hi = maxPx;
    let best = minPx;

    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      textEl.style.fontSize = mid + 'px';
      const lines = countVisualLines(textEl);
      const height = textEl.getBoundingClientRect().height;
      if (lines <= maxLines && height <= availH + 1) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    textEl.style.fontSize = best + 'px';
  }

  function fitAllChallengeBoxes(rootEl) {
    const scope = rootEl || document;
    const boxes = scope.querySelectorAll('[data-autofit-box]');
    boxes.forEach(function (box) {
      const textEl = box.querySelector('.tt-fit-text');
      if (!textEl) return;
      const maxPx = Number(box.getAttribute('data-max-px')) || 40;
      const minPx = Number(box.getAttribute('data-min-px')) || 10;
      const maxLines = Number(box.getAttribute('data-max-lines')) || 5;
      fitTextToBox(box, textEl, { maxLines: maxLines, maxPx: maxPx, minPx: minPx });
    });
  }

  function getChallengeQuestionsForState(state) {
    const all = (state && state.questions && state.questions.challenge) || [];
    const topics = (state && state.challengeTopics) || [];
    const ch = (state && state.challenge) || {};
    if (ch.selectedTopicIndex >= 0 && ch.selectedTopicIndex < topics.length) {
      const topicName = topics[ch.selectedTopicIndex];
      return {
        hasTopic: true,
        topicName: topicName,
        list: all.filter(function (q) {
          return q.topic === topicName;
        }),
      };
    }
    return {
      hasTopic: false,
      topicName: '',
      list: [],
    };
  }

  function renderChallengeView(container, state, options) {
    if (!container) return;
    const role = (options && options.role) || 'viewer';
    const isController = role === 'controller';
    const isHost = role === 'host';
    const isViewer = role === 'viewer';
    const client = options && options.client;
    const onError = (options && options.onError) || function () {};

    container.textContent = '';

    const ch = (state && state.challenge) || {
      subView: 'topics',
      selectedTopicIndex: -1,
      selectedQuestionIndex: 0,
      selectedAnswer: null,
      revealed: false,
    };
    const topics = (state && state.challengeTopics) || [];
    const hasTopic = ch.selectedTopicIndex >= 0 && ch.selectedTopicIndex < topics.length;
    const effectiveSubView = ch.subView === 'question' && hasTopic ? 'question' : 'topics';

    const wrapper = createEl('div', 'tt-wrapper');

    // Controller toolbar for sub-views and question actions
    if (isController && client) {
      const toolbar = createEl('div', 'tt-toolbar');

      const subTabs = createEl('div', 'tt-subview-tabs');
      const topicsBtn = createEl(
        'button',
        'subview-btn' + (effectiveSubView === 'topics' ? ' active' : ''),
        'Bảng chủ đề'
      );
      topicsBtn.type = 'button';
      topicsBtn.setAttribute('aria-pressed', effectiveSubView === 'topics' ? 'true' : 'false');
      topicsBtn.addEventListener('click', function () {
        client.setChallengeSubView('topics').catch(onError);
      });
      subTabs.appendChild(topicsBtn);

      const questionBtn = createEl(
        'button',
        'subview-btn' + (effectiveSubView === 'question' ? ' active' : ''),
        'Câu hỏi'
      );
      questionBtn.type = 'button';
      questionBtn.disabled = !hasTopic;
      questionBtn.title = hasTopic ? '' : 'Hãy chọn 1 chủ đề trước';
      questionBtn.setAttribute('aria-pressed', effectiveSubView === 'question' ? 'true' : 'false');
      questionBtn.addEventListener('click', function () {
        if (!hasTopic) {
          onError(new Error('Vui lòng chọn 1 chủ đề trước khi mở câu hỏi.'));
          return;
        }
        client.setChallengeSubView('question').catch(onError);
      });
      subTabs.appendChild(questionBtn);

      toolbar.appendChild(subTabs);

      const actions = createEl('div', 'tt-actions');
      if (effectiveSubView === 'topics') {
        if (!hasTopic) {
          actions.appendChild(
            createEl('span', 'meta-line', 'Chọn 1 chủ đề để mở câu hỏi')
          );
        }
        const clearBtn = createEl('button', '', 'Bỏ chọn chủ đề');
        clearBtn.type = 'button';
        clearBtn.disabled = !hasTopic;
        clearBtn.addEventListener('click', function () {
          client.setChallengeTopicIndex(-1).catch(onError);
        });
        actions.appendChild(clearBtn);
      } else {
        const group = getChallengeQuestionsForState(state);
        const total = group.list.length;
        const idx = Math.max(0, Math.min(ch.selectedQuestionIndex || 0, Math.max(0, total - 1)));

        const prevBtn = createEl('button', '', 'Câu trước');
        prevBtn.type = 'button';
        prevBtn.disabled = idx <= 0 || total === 0;
        prevBtn.addEventListener('click', function () {
          client.setChallengeQuestionIndex(idx - 1).catch(onError);
        });

        const nextBtn = createEl('button', '', 'Câu tiếp');
        nextBtn.type = 'button';
        nextBtn.disabled = idx >= total - 1 || total === 0;
        nextBtn.addEventListener('click', function () {
          client.setChallengeQuestionIndex(idx + 1).catch(onError);
        });

        const clearAnsBtn = createEl('button', '', 'Bỏ chọn đáp án');
        clearAnsBtn.type = 'button';
        clearAnsBtn.disabled = ch.selectedAnswer === null && !ch.revealed;
        clearAnsBtn.addEventListener('click', function () {
          client
            .setChallengeReveal(false)
            .then(function () {
              return client.setChallengeAnswer(null);
            })
            .catch(onError);
        });

        const revealBtn = createEl(
          'button',
          ch.revealed ? 'btn-primary' : '',
          ch.revealed ? 'Ẩn đáp án đúng' : 'Hiện đáp án đúng'
        );
        revealBtn.type = 'button';
        revealBtn.disabled = total === 0;
        revealBtn.addEventListener('click', function () {
          const nextRevealed = !ch.revealed;
          if (nextRevealed && isController) {
            const grp = getChallengeQuestionsForState(state);
            const currentQ =
              grp.hasTopic && grp.list.length
                ? grp.list[
                    Math.max(0, Math.min(ch.selectedQuestionIndex || 0, grp.list.length - 1))
                  ]
                : null;
            if (currentQ && ch.selectedAnswer !== null && ch.selectedAnswer !== undefined) {
              const file =
                ch.selectedAnswer === currentQ.correctIndex ? 'Đúng.mp3' : 'Sai.mp3';
              if (client && typeof client.playAudio === 'function') {
                client.playAudio(file, { channel: 'sfx', loop: false }).catch(function () {});
              }
            }
          }
          client.setChallengeReveal(nextRevealed).catch(onError);
        });

        const closeQuestionBtn = createEl('button', '', 'Đóng câu hỏi');
        closeQuestionBtn.type = 'button';
        closeQuestionBtn.addEventListener('click', function () {
          client
            .setChallengeReveal(false)
            .then(function () {
              return client.setChallengeAnswer(null);
            })
            .then(function () {
              return client.setChallengeSubView('topics');
            })
            .catch(onError);
        });

        actions.appendChild(prevBtn);
        actions.appendChild(nextBtn);
        actions.appendChild(clearAnsBtn);
        actions.appendChild(revealBtn);
        actions.appendChild(closeQuestionBtn);
      }

      const isGraphicsVisible = !state || state.viewerGraphicsVisible !== false;
      const graphicsBtn = createEl(
        'button',
        isGraphicsVisible ? '' : 'btn-primary',
        isGraphicsVisible ? 'Ẩn đồ họa' : 'Hiện đồ họa'
      );
      graphicsBtn.type = 'button';
      graphicsBtn.setAttribute('aria-pressed', isGraphicsVisible ? 'false' : 'true');
      graphicsBtn.addEventListener('click', function () {
        client.setViewerGraphicsVisible(!isGraphicsVisible).catch(onError);
      });
      actions.appendChild(graphicsBtn);

      toolbar.appendChild(actions);
      wrapper.appendChild(toolbar);
    }

    // Sub-view 1: Bảng chủ đề (2 columns x 2 rows)
    if (effectiveSubView !== 'question') {
      if (!topics.length) {
        wrapper.appendChild(
          createEl('div', 'tt-empty', 'Chưa có chủ đề trong file Excel.')
        );
        container.appendChild(wrapper);
        return;
      }

      const grid = createEl('div', 'tt-topics-grid');
      for (let i = 0; i < 4; i += 1) {
        const topicName = topics[i] || '—';
        const isSelected = ch.selectedTopicIndex === i;
        const tag = isController ? 'button' : 'div';
        const box = createEl(tag, 'tt-topic-box' + (isSelected ? ' selected' : ''));
        if (isController) {
          box.type = 'button';
          box.disabled = !topics[i];
          box.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
          box.addEventListener('click', function () {
            client.setChallengeTopicIndex(i).catch(onError);
          });
        }
        box.setAttribute('data-autofit-box', '1');
        box.setAttribute('data-max-lines', '3');
        box.setAttribute('data-max-px', isViewer ? '32' : '26');
        box.setAttribute('data-min-px', '12');
        box.appendChild(createEl('span', 'tt-fit-text', topicName));
        grid.appendChild(box);
      }
      wrapper.appendChild(grid);
      container.appendChild(wrapper);
      fitAllChallengeBoxes(container);
      return;
    }

    // Sub-view 2: Câu hỏi (1 question box + 2 horizontal answer boxes, max 5 lines each)
    const group = getChallengeQuestionsForState(state);
    if (!group.hasTopic || !group.list.length) {
      wrapper.appendChild(
        createEl('div', 'tt-empty', 'Vui lòng chọn 1 chủ đề trước.')
      );
      container.appendChild(wrapper);
      return;
    }

    const qIdx = Math.max(0, Math.min(ch.selectedQuestionIndex || 0, group.list.length - 1));
    const q = group.list[qIdx];

    const stage = createEl('div', 'tt-question-stage');

    // Question box (default black bg / white text => 21.00:1)
    const qBox = createEl('div', 'tt-question-box');
    qBox.setAttribute('data-autofit-box', '1');
    qBox.setAttribute('data-max-lines', '5');
    qBox.setAttribute('data-max-px', isViewer ? '28' : '24');
    qBox.setAttribute('data-min-px', '10');
    qBox.appendChild(createEl('span', 'tt-fit-text', q.question));
    stage.appendChild(qBox);

    // 2 answer boxes in 1 horizontal row
    const ansRow = createEl('div', 'tt-answers-row');
    [0, 1].forEach(function (optIdx) {
      const optNumber = optIdx + 1;
      const optText = q.options[optIdx] || '';
      const isCorrect = optNumber === q.correctIndex;
      const isSelected = ch.selectedAnswer === optNumber;

      let stateClass = '';
      if (ch.revealed) {
        stateClass = isCorrect ? ' correct' : ' wrong';
      } else if (isSelected) {
        stateClass = ' selected';
      }

      const tag = isController ? 'button' : 'div';
      const box = createEl(tag, 'tt-answer-box' + stateClass);
      if (isController) {
        box.type = 'button';
        box.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
        box.addEventListener('click', function () {
          client.setChallengeAnswer(optNumber).catch(onError);
        });
      }
      box.setAttribute('data-autofit-box', '1');
      box.setAttribute('data-max-lines', '5');
      box.setAttribute('data-max-px', isViewer ? '24' : '20');
      box.setAttribute('data-min-px', '10');
      box.appendChild(createEl('span', 'tt-fit-text', optText));
      ansRow.appendChild(box);
    });
    stage.appendChild(ansRow);

    if (isHost || isController) {
      const note = createEl('div', 'tt-host-note');
      note.appendChild(
        createEl(
          'div',
          'tt-host-note-title',
          'Đáp án đúng: Đáp án ' + q.correctIndex
        )
      );
      if (q.explanation) {
        note.appendChild(createEl('div', '', q.explanation));
      }
      stage.appendChild(note);
    }

    wrapper.appendChild(stage);
    container.appendChild(wrapper);

    fitAllChallengeBoxes(container);
  }

  const LETTER_LIST = ['A', 'B', 'C', 'D'];
  let untangleTickTimer = null;
  let serverClockOffsetMs = 0;

  function stopUntangleTick() {
    if (untangleTickTimer) {
      clearInterval(untangleTickTimer);
      untangleTickTimer = null;
    }
  }

  function formatElapsedMs(ms) {
    if (ms === null || ms === undefined || Number.isNaN(Number(ms))) return '—';
    const sec = Math.max(0, Number(ms) / 1000);
    return sec.toFixed(2).replace('.', ',') + ' giây';
  }

  function formatOptionLetter(opt) {
    if (opt === 1 || opt === 2 || opt === 3 || opt === 4) {
      return LETTER_LIST[opt - 1];
    }
    return '—';
  }

  function startUntangleTick(state, timerEl, onExpire) {
    stopUntangleTick();
    if (!timerEl) return;
    const gr = (state && state.untangle) || {};

    function update() {
      if (!gr.timerRunning || !gr.timerEndsAt) {
        if (gr.timerStartedAt && gr.timerEndsAt && Date.now() + serverClockOffsetMs >= gr.timerEndsAt) {
          timerEl.textContent = '0';
        } else {
          timerEl.textContent = '10';
        }
        timerEl.className = 'gr-timer mono';
        stopUntangleTick();
        return;
      }

      const remainingMs = gr.timerEndsAt - (Date.now() + serverClockOffsetMs);
      if (remainingMs <= 0) {
        timerEl.textContent = '0';
        timerEl.className = 'gr-timer mono';
        stopUntangleTick();
        if (onExpire) onExpire();
        return;
      }

      timerEl.textContent = String(Math.ceil(remainingMs / 1000));
      timerEl.className = 'gr-timer mono';
    }

    update();
    if (gr.timerRunning && gr.timerEndsAt) {
      untangleTickTimer = setInterval(update, 100);
    }
  }

  function renderUntangleView(container, state, options) {
    if (!container) return;
    stopUntangleTick();

    const role = (options && options.role) || 'viewer';
    const isController = role === 'controller';
    const isHost = role === 'host';
    const isPlayer = role === 'player1' || role === 'player2';
    const isViewer = role === 'viewer';
    const client = options && options.client;
    const onError = (options && options.onError) || function () {};

    if (state && typeof state.serverNow === 'number') {
      serverClockOffsetMs = state.serverNow - Date.now();
    }

    container.textContent = '';

    const list = (state && state.questions && state.questions.untangle) || [];
    const gr = (state && state.untangle) || {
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
    };
    const answers = gr.answers || {
      player1: { option: null, timeMs: null },
      player2: { option: null, timeMs: null },
    };

    const wrapper = createEl('div', 'gr-wrapper');
    let timerEl = null;

    if (isController && client) {
      const toolbar = createEl('div', 'gr-toolbar');
      const actions = createEl('div', 'gr-actions');

      const showBtn = createEl(
        'button',
        gr.questionVisible ? 'btn-primary' : '',
        'Hiện câu hỏi'
      );
      showBtn.type = 'button';
      showBtn.disabled = !list.length || gr.questionVisible;
      showBtn.addEventListener('click', function () {
        client.setUntangleShowQuestion(true).catch(onError);
      });

      const timerBtn = createEl(
        'button',
        gr.timerRunning ? 'btn-primary' : '',
        '10 giây trả lời'
      );
      timerBtn.type = 'button';
      timerBtn.disabled = !list.length || !gr.questionVisible;
      timerBtn.addEventListener('click', function () {
        client
          .startUntangleTimer()
          .then(function () {
            if (client && typeof client.playAudio === 'function') {
              client.playAudio('10s.mp3', { channel: 'sfx', loop: false }).catch(function () {});
            }
          })
          .catch(onError);
      });

      const revealBtn = createEl(
        'button',
        gr.revealed ? 'btn-primary' : '',
        gr.revealed ? 'Ẩn đáp án đúng' : 'Hiện đáp án đúng'
      );
      revealBtn.type = 'button';
      revealBtn.disabled = !list.length || !gr.questionVisible;
      revealBtn.addEventListener('click', function () {
        const nextRevealed = !gr.revealed;
        client
          .setUntangleReveal(nextRevealed)
          .then(function () {
            if (nextRevealed && client && typeof client.playAudio === 'function') {
              client.playAudio('Đúng.mp3', { channel: 'sfx', loop: false }).catch(function () {});
            }
          })
          .catch(onError);
      });

      const closeBtn = createEl('button', '', 'Đóng câu');
      closeBtn.type = 'button';
      closeBtn.disabled = !gr.questionVisible && !gr.timerRunning && !gr.revealed;
      closeBtn.addEventListener('click', function () {
        client.setUntangleShowQuestion(false).catch(onError);
      });

      const nextBtn = createEl('button', '', 'Câu hỏi mới');
      nextBtn.type = 'button';
      nextBtn.disabled = list.length <= 1;
      nextBtn.addEventListener('click', function () {
        client.nextUntangleQuestion().catch(onError);
      });

      const isGraphicsVisible = !state || state.viewerGraphicsVisible !== false;
      const graphicsBtn = createEl(
        'button',
        isGraphicsVisible ? '' : 'btn-primary',
        isGraphicsVisible ? 'Ẩn đồ họa' : 'Hiện đồ họa'
      );
      graphicsBtn.type = 'button';
      graphicsBtn.setAttribute('aria-pressed', isGraphicsVisible ? 'false' : 'true');
      graphicsBtn.addEventListener('click', function () {
        client.setViewerGraphicsVisible(!isGraphicsVisible).catch(onError);
      });

      actions.appendChild(showBtn);
      actions.appendChild(timerBtn);
      actions.appendChild(revealBtn);
      actions.appendChild(closeBtn);
      actions.appendChild(nextBtn);
      actions.appendChild(graphicsBtn);
      toolbar.appendChild(actions);

      timerEl = createEl('div', 'gr-timer mono', '10');
      toolbar.appendChild(timerEl);
      wrapper.appendChild(toolbar);
    }

    if (!list.length) {
      if (!isViewer) {
        wrapper.appendChild(
          createEl('div', 'tt-empty', 'Chưa có câu hỏi cho phần Gỡ rối.')
        );
      }
      container.appendChild(wrapper);
      return;
    }

    const qIdx = Math.max(0, Math.min(gr.selectedQuestionIndex || 0, list.length - 1));
    const q = list[qIdx];

    // Non-controller screens show blank area when question is closed
    if (!isController && !gr.questionVisible) {
      container.appendChild(wrapper);
      return;
    }

    const stage = createEl('div', 'gr-stage');

    if ((isHost || isPlayer) && !timerEl) {
      const topRow = createEl('div', 'gr-toolbar');
      topRow.style.justifyContent = 'flex-end';
      timerEl = createEl('div', 'gr-timer mono', '10');
      topRow.appendChild(timerEl);
      stage.appendChild(topRow);
    }

    // Question box
    const qBox = createEl('div', 'gr-question-box');
    qBox.setAttribute('data-autofit-box', '1');
    qBox.setAttribute('data-max-lines', '5');
    qBox.setAttribute('data-max-px', isViewer ? '26' : '22');
    qBox.setAttribute('data-min-px', '10');
    qBox.appendChild(createEl('span', 'tt-fit-text', q.question));
    stage.appendChild(qBox);

    // 3 option boxes (A, B, C)
    const optsGrid = createEl('div', 'gr-options-grid');
    [0, 1, 2].forEach(function (optIdx) {
      const optNum = optIdx + 1;
      const optText = q.options[optIdx] || '';
      const isCorrect = optNum === q.correctIndex;
      let cls = 'gr-option-box';
      if (gr.revealed) {
        cls += isCorrect ? ' correct' : ' wrong';
      }
      const box = createEl('div', cls);
      box.appendChild(createEl('span', 'gr-opt-letter mono', LETTER_LIST[optIdx]));
      const body = createEl('div', 'gr-option-body');
      body.setAttribute('data-autofit-box', '1');
      body.setAttribute('data-max-lines', '5');
      body.setAttribute('data-max-px', isViewer ? '22' : '18');
      body.setAttribute('data-min-px', '9');
      body.appendChild(createEl('span', 'tt-fit-text', optText));
      body.style.width = '100%';
      box.appendChild(body);
      optsGrid.appendChild(box);
    });
    stage.appendChild(optsGrid);

    // Player view: 3 A/B/C buttons (locked by default, unlocked only during 10s timer) + personal response box
    if (isPlayer) {
      const myAns = answers[role] || { option: null, timeMs: null };
      const nowServer = Date.now() + serverClockOffsetMs;
      const isUnlocked =
        Boolean(gr.timerRunning) &&
        Boolean(gr.timerEndsAt) &&
        nowServer < gr.timerEndsAt &&
        myAns.option === null;

      const btnRow = createEl('div', 'gr-player-controls');
      [1, 2, 3].forEach(function (optNum) {
        const isPicked = myAns.option === optNum;
        const btn = createEl(
          'button',
          'gr-abc-btn mono' + (isPicked ? ' picked' : ''),
          LETTER_LIST[optNum - 1]
        );
        btn.type = 'button';
        btn.disabled = !isUnlocked;
        btn.addEventListener('click', function () {
          if (!client) return;
          btn.disabled = true;
          client.submitUntangleAnswer(role, optNum).catch(onError);
        });
        btnRow.appendChild(btn);
      });
      stage.appendChild(btnRow);

      const respGrid = createEl('div', 'gr-responses-grid single');
      const respBox = createEl('div', 'gr-response-box');
      respBox.appendChild(
        createEl('span', 'gr-response-name', getPlayerName(state, role))
      );
      const dataWrap = createEl('div', 'gr-response-data mono');
      dataWrap.appendChild(
        createEl('span', '', 'Đáp án: ' + formatOptionLetter(myAns.option))
      );
      dataWrap.appendChild(createEl('span', 'meta-sep', '·'));
      dataWrap.appendChild(
        createEl('span', '', 'Thời gian: ' + formatElapsedMs(myAns.timeMs))
      );
      respBox.appendChild(dataWrap);
      respGrid.appendChild(respBox);
      stage.appendChild(respGrid);
    }

    // Controller & Host: both players' answer and response time panels
    if (isController || isHost) {
      const respGrid = createEl('div', 'gr-responses-grid');
      [
        { key: 'player1', label: getPlayerName(state, 'player1') },
        { key: 'player2', label: getPlayerName(state, 'player2') },
      ].forEach(function (p) {
        const ans = answers[p.key] || { option: null, timeMs: null };
        const box = createEl('div', 'gr-response-box');
        box.appendChild(createEl('span', 'gr-response-name', p.label));
        const dataWrap = createEl('div', 'gr-response-data mono');
        dataWrap.appendChild(
          createEl('span', '', 'Đáp án: ' + formatOptionLetter(ans.option))
        );
        dataWrap.appendChild(createEl('span', 'meta-sep', '·'));
        dataWrap.appendChild(
          createEl('span', '', 'Thời gian: ' + formatElapsedMs(ans.timeMs))
        );
        box.appendChild(dataWrap);
        respGrid.appendChild(box);
      });
      stage.appendChild(respGrid);

      const note = createEl('div', 'tt-host-note');
      note.appendChild(
        createEl(
          'div',
          'tt-host-note-title',
          'Đáp án đúng: ' + formatOptionLetter(q.correctIndex)
        )
      );
      if (q.explanation) {
        note.appendChild(createEl('div', '', q.explanation));
      }
      stage.appendChild(note);
    }

    wrapper.appendChild(stage);
    container.appendChild(wrapper);

    fitAllChallengeBoxes(container);

    if (timerEl) {
      startUntangleTick(state, timerEl, function () {
        if (isPlayer) {
          container.querySelectorAll('.gr-abc-btn').forEach(function (b) {
            b.disabled = true;
          });
        }
      });
    }
  }

  // ============================================
  // VÒNG 3: ĐỐI ĐẦU (Three.js 3D Physics 30-ball cage + 3-row Q&A + Buzzer)
  // ============================================
  let h2hUiTimerId = null;
  let h2h3dMod = null;
  let h2h3dPromise = null;
  let h2h3dMountEl = null;
  let h2h3dInstance = null;

  function loadH2h3D() {
    if (h2h3dMod) return Promise.resolve(h2h3dMod);
    if (!h2h3dPromise) {
      h2h3dPromise = import('/h2h-3d.mjs')
        .then(function (mod) {
          h2h3dMod = mod;
          return mod;
        })
        .catch(function (err) {
          console.error('Failed to load h2h 3D module:', err);
          h2h3dPromise = null;
          return null;
        });
    }
    return h2h3dPromise;
  }

  // Kick off loading immediately so Three.js & physics cache fast
  loadH2h3D();

  function stopH2hTimersOnly() {
    if (h2hUiTimerId !== null) {
      clearInterval(h2hUiTimerId);
      h2hUiTimerId = null;
    }
  }

  function destroyH2h3D() {
    if (h2h3dInstance) {
      try {
        h2h3dInstance.destroy();
      } catch {
        // ignore disposal errors
      }
      h2h3dInstance = null;
    }
    h2h3dMountEl = null;
  }

  function stopH2hAnim() {
    stopH2hTimersOnly();
    destroyH2h3D();
  }

  function getCagePhase(cage) {
    if (!cage) return 'idle';
    if (cage.phase === 'spinning' || cage.phase === 'stopping' || cage.phase === 'idle') {
      return cage.phase;
    }
    return cage.isSpinning ? 'spinning' : 'idle';
  }

  function ensureH2h3DMount() {
    if (!h2h3dMountEl) {
      h2h3dMountEl = createEl('div', 'h2h-cage-3d-mount');
    }
    return h2h3dMountEl;
  }

  function mountAndSyncH2h3D(cage, uiHooks) {
    stopH2hTimersOnly();
    const mountEl = ensureH2h3DMount();
    const getServerNow = function () {
      return Date.now() + serverClockOffsetMs;
    };

    function updateControlsAndReadout() {
      const nowServer = getServerNow();
      const phase = getCagePhase(cage);
      const minSpinMs = (cage && cage.minSpinMs) || 15000;
      const readoutEl = uiHooks && uiHooks.readoutEl;
      const stopEntries = (uiHooks && uiHooks.stopEntries) || [];

      if (phase === 'spinning' && cage.spinStartedAt) {
        const elapsed = Math.max(0, nowServer - cage.spinStartedAt);
        const remainMs = Math.max(0, minSpinMs - elapsed);
        const canStopTime = remainMs <= 0;

        stopEntries.forEach(function (entry) {
          const btn = entry.btn;
          const allowed = Boolean(entry.allowed);
          btn.disabled = !(canStopTime && allowed);
          btn.textContent = 'Dừng';
          if (canStopTime && allowed) {
            btn.classList.add('ready');
          } else {
            btn.classList.remove('ready');
          }
        });

        if (readoutEl) {
          readoutEl.hidden = false;
          readoutEl.textContent = canStopTime
            ? '0'
            : String(Math.ceil(remainMs / 1000));
        }
      } else if (phase === 'stopping') {
        stopEntries.forEach(function (entry) {
          entry.btn.disabled = true;
          entry.btn.textContent = 'Dừng';
          entry.btn.classList.remove('ready');
        });
        if (readoutEl) {
          readoutEl.textContent = '';
          readoutEl.hidden = true;
        }
      } else {
        stopEntries.forEach(function (entry) {
          entry.btn.disabled = true;
          entry.btn.textContent = 'Dừng';
          entry.btn.classList.remove('ready');
        });
        if (readoutEl) {
          if (cage && cage.lastDrawnBall) {
            readoutEl.hidden = false;
            readoutEl.textContent = 'Bóng: ' + formatScore(cage.lastDrawnBall.value);
          } else {
            readoutEl.textContent = '';
            readoutEl.hidden = true;
          }
        }
      }
    }

    updateControlsAndReadout();
    const phase = getCagePhase(cage);
    if (phase === 'spinning' || phase === 'stopping') {
      h2hUiTimerId = setInterval(updateControlsAndReadout, 100);
    }

    if (h2h3dInstance) {
      h2h3dInstance.update(cage, getServerNow);
      return;
    }

    loadH2h3D().then(function (mod) {
      if (!mod || !mountEl.isConnected) return;
      if (!h2h3dInstance) {
        h2h3dInstance = mod.createH2h3DViewer(mountEl);
      }
      h2h3dInstance.update(cage, getServerNow);
    });
  }

  function renderHeadToHeadView(container, state, options) {
    if (!container) return;
    stopH2hTimersOnly();

    const role = (options && options.role) || 'viewer';
    const isController = role === 'controller';
    const isHost = role === 'host';
    const isPlayer = role === 'player1' || role === 'player2';
    const isViewer = role === 'viewer';
    const client = options && options.client;
    const onError = (options && options.onError) || function () {};

    if (state && typeof state.serverNow === 'number') {
      serverClockOffsetMs = state.serverNow - Date.now();
    }

    const h2h = (state && state.headtohead) || {
      subView: 'balls',
      ballCage: {
        balls: [],
        phase: 'idle',
        isSpinning: false,
        unlockedPlayer: null,
        spinningBy: null,
        spinSeed: 1,
        spinStartedAt: null,
        minSpinMs: 15000,
        stopRequestedAt: null,
        stopDurationMs: 2800,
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
    };
    const cage = h2h.ballCage || {};
    const subView = h2h.subView === 'question' ? 'question' : 'balls';
    const qList = (state && state.questions && state.questions.headtohead) || [];

    // Destroy 3D viewer only when switching to question sub-view
    if (subView !== 'balls') {
      destroyH2h3D();
    }

    // Detach mount temporarily before clearing container so WebGL context stays alive
    if (h2h3dMountEl && h2h3dMountEl.parentNode) {
      h2h3dMountEl.parentNode.removeChild(h2h3dMountEl);
    }

    container.textContent = '';

    const wrapper = createEl('div', 'h2h-wrapper');

    const stopEntries = [];
    const cagePhase = getCagePhase(cage);
    const unlockedPlayer = cage.unlockedPlayer || null;

    // Controller toolbar
    if (isController && client) {
      const toolbar = createEl('div', 'h2h-toolbar');

      const leftGroup = createEl('div', 'h2h-toolbar-group');
      const ballsTab = createEl(
        'button',
        'subview-btn' + (subView === 'balls' ? ' active' : ''),
        'View bóng'
      );
      ballsTab.type = 'button';
      ballsTab.addEventListener('click', function () {
        client.setH2hSubView('balls').catch(onError);
      });

      const qTab = createEl(
        'button',
        'subview-btn' + (subView === 'question' ? ' active' : ''),
        'View câu hỏi'
      );
      qTab.type = 'button';
      qTab.addEventListener('click', function () {
        client.setH2hSubView('question').catch(onError);
      });
      leftGroup.appendChild(ballsTab);
      leftGroup.appendChild(qTab);
      toolbar.appendChild(leftGroup);

      const rightGroup = createEl('div', 'h2h-toolbar-group');

      if (subView === 'balls') {
        const spinBtn = createEl('button', cagePhase === 'spinning' ? 'btn-primary' : '', 'Quay');
        spinBtn.type = 'button';
        spinBtn.disabled = cagePhase !== 'idle' || !(cage.balls && cage.balls.length);
        spinBtn.addEventListener('click', function () {
          client.spinH2hCage('controller').catch(onError);
        });

        const stopBtn = createEl('button', 'h2h-stop-btn', 'Dừng');
        stopBtn.type = 'button';
        stopBtn.disabled = true;
        stopBtn.addEventListener('click', function () {
          stopBtn.disabled = true;
          client.stopH2hCage('controller').catch(onError);
        });
        stopEntries.push({ btn: stopBtn, allowed: true });

        const p1Open = unlockedPlayer === 'player1';
        const openP1Btn = createEl(
          'button',
          p1Open ? 'btn-primary' : '',
          p1Open ? 'Đang mở Player 1' : 'Mở Player 1'
        );
        openP1Btn.type = 'button';
        openP1Btn.disabled = cagePhase !== 'idle';
        openP1Btn.setAttribute('aria-pressed', p1Open ? 'true' : 'false');
        openP1Btn.addEventListener('click', function () {
          client.openH2hPlayer('player1').catch(onError);
        });

        const p2Open = unlockedPlayer === 'player2';
        const openP2Btn = createEl(
          'button',
          p2Open ? 'btn-primary' : '',
          p2Open ? 'Đang mở Player 2' : 'Mở Player 2'
        );
        openP2Btn.type = 'button';
        openP2Btn.disabled = cagePhase !== 'idle';
        openP2Btn.setAttribute('aria-pressed', p2Open ? 'true' : 'false');
        openP2Btn.addEventListener('click', function () {
          client.openH2hPlayer('player2').catch(onError);
        });

        const resetBtn = createEl('button', '', 'Reset lồng bóng');
        resetBtn.type = 'button';
        resetBtn.addEventListener('click', function () {
          client.resetH2hCage().catch(onError);
        });

        rightGroup.appendChild(spinBtn);
        rightGroup.appendChild(stopBtn);
        rightGroup.appendChild(openP1Btn);
        rightGroup.appendChild(openP2Btn);
        rightGroup.appendChild(resetBtn);
      } else {
        const showBtn = createEl('button', h2h.questionVisible ? 'btn-primary' : '', 'Hiện câu hỏi');
        showBtn.type = 'button';
        showBtn.disabled = !qList.length || h2h.questionVisible;
        showBtn.addEventListener('click', function () {
          client.setH2hShowQuestion(true).catch(onError);
        });

        const closeBtn = createEl('button', '', 'Đóng câu hỏi');
        closeBtn.type = 'button';
        closeBtn.disabled = !h2h.questionVisible && !h2h.revealed;
        closeBtn.addEventListener('click', function () {
          client.setH2hShowQuestion(false).catch(onError);
        });

        const nextBtn = createEl('button', '', 'Câu hỏi mới');
        nextBtn.type = 'button';
        nextBtn.disabled = qList.length <= 1;
        nextBtn.addEventListener('click', function () {
          client.nextH2hQuestion().catch(onError);
        });

        const checkBtn = createEl('button', '', 'Đúng hay sai');
        checkBtn.type = 'button';
        checkBtn.disabled =
          !h2h.questionVisible ||
          h2h.selectedAnswer === null ||
          h2h.selectedAnswer === undefined ||
          !qList.length;
        checkBtn.addEventListener('click', function () {
          const currentQ = qList.length
            ? qList[Math.max(0, Math.min(h2h.selectedQuestionIndex || 0, qList.length - 1))]
            : null;
          if (!currentQ || h2h.selectedAnswer === null || h2h.selectedAnswer === undefined) {
            return;
          }
          const isCorrect = h2h.selectedAnswer === currentQ.correctIndex;
          const file = isCorrect ? 'Đúng.mp3' : 'Sai.mp3';
          client
            .checkH2hAnswer()
            .then(function () {
              if (client && typeof client.playAudio === 'function') {
                client.playAudio(file, { channel: 'sfx', loop: false }).catch(function () {});
              }
            })
            .catch(onError);
        });

        const revealBtn = createEl(
          'button',
          h2h.revealed ? 'btn-primary' : '',
          h2h.revealed ? 'Ẩn đáp án đúng' : 'Hiện đáp án đúng'
        );
        revealBtn.type = 'button';
        revealBtn.disabled = !h2h.questionVisible;
        revealBtn.addEventListener('click', function () {
          const nextRevealed = !h2h.revealed;
          client
            .setH2hReveal(nextRevealed)
            .then(function () {
              if (nextRevealed && client && typeof client.playAudio === 'function') {
                client.playAudio('Đúng.mp3', { channel: 'sfx', loop: false }).catch(function () {});
              }
            })
            .catch(onError);
        });

        const openBellBtn = createEl('button', h2h.bellOpen ? 'btn-primary' : '', 'Mở chuông');
        openBellBtn.type = 'button';
        openBellBtn.addEventListener('click', function () {
          client.controlH2hBell('open').catch(onError);
        });

        const lockBellBtn = createEl('button', '', 'Khóa chuông');
        lockBellBtn.type = 'button';
        lockBellBtn.addEventListener('click', function () {
          client.controlH2hBell('lock').catch(onError);
        });

        const resetOpenBtn = createEl('button', '', 'Reset và mở');
        resetOpenBtn.type = 'button';
        resetOpenBtn.addEventListener('click', function () {
          client.controlH2hBell('reset-open').catch(onError);
        });

        const resetLockBtn = createEl('button', '', 'Reset và khóa');
        resetLockBtn.type = 'button';
        resetLockBtn.addEventListener('click', function () {
          client.controlH2hBell('reset-lock').catch(onError);
        });

        rightGroup.appendChild(showBtn);
        rightGroup.appendChild(closeBtn);
        rightGroup.appendChild(nextBtn);
        rightGroup.appendChild(checkBtn);
        rightGroup.appendChild(revealBtn);
        rightGroup.appendChild(openBellBtn);
        rightGroup.appendChild(lockBellBtn);
        rightGroup.appendChild(resetOpenBtn);
        rightGroup.appendChild(resetLockBtn);
      }

      const isGraphicsVisible = !state || state.viewerGraphicsVisible !== false;
      const graphicsBtn = createEl(
        'button',
        isGraphicsVisible ? '' : 'btn-primary',
        isGraphicsVisible ? 'Ẩn đồ họa' : 'Hiện đồ họa'
      );
      graphicsBtn.type = 'button';
      graphicsBtn.setAttribute('aria-pressed', isGraphicsVisible ? 'false' : 'true');
      graphicsBtn.addEventListener('click', function () {
        client.setViewerGraphicsVisible(!isGraphicsVisible).catch(onError);
      });
      rightGroup.appendChild(graphicsBtn);

      toolbar.appendChild(rightGroup);
      wrapper.appendChild(toolbar);
    }

    // =====================================
    // Sub-view 1: VIEW BÓNG (30 sky-blue balls 3D cage)
    // =====================================
    if (subView === 'balls') {
      const mountEl = ensureH2h3DMount();

      // VIEWER: ONLY the 3D lottery cage — nothing else!
      if (isViewer) {
        const viewerOnly = createEl('div', 'h2h-viewer-only-cage');
        viewerOnly.appendChild(mountEl);
        wrapper.appendChild(viewerOnly);
        container.appendChild(wrapper);
        mountAndSyncH2h3D(cage, { readoutEl: null, stopEntries: [] });
        return;
      }

      const layout = createEl('div', 'h2h-balls-layout');

      // Player 1 card
      const p1Card = createEl(
        'div',
        'h2h-player-ball-card' + (cage.revealedPlayer1 ? ' opened' : '')
      );
      p1Card.appendChild(createEl('div', 'h2h-ball-label', getPlayerName(state, 'player1')));
      p1Card.appendChild(
        createEl(
          'div',
          'h2h-ball-value mono',
          cage.revealedPlayer1 ? formatScore(cage.revealedPlayer1.value) : '—'
        )
      );

      // Center 3D cage
      const cagePanel = createEl('div', 'h2h-cage-panel');
      cagePanel.appendChild(mountEl);

      const readout = createEl('div', 'h2h-drawn-readout mono');
      readout.hidden = true;
      cagePanel.appendChild(readout);

      // Player spin & stop controls (LOCKED unless Controller opens this player!)
      if (isPlayer && client) {
        const isUnlockedForMe = unlockedPlayer === role;
        const pControls = createEl('div', 'h2h-player-cage-controls');

        const pSpinBtn = createEl(
          'button',
          'h2h-cage-action-btn' + (cagePhase === 'spinning' && cage.spinningBy === role ? ' btn-primary' : ''),
          'Quay'
        );
        pSpinBtn.type = 'button';
        pSpinBtn.disabled = !isUnlockedForMe || cagePhase !== 'idle' || !(cage.balls && cage.balls.length);
        pSpinBtn.addEventListener('click', function () {
          client.spinH2hCage(role).catch(onError);
        });

        const pStopBtn = createEl('button', 'h2h-cage-action-btn h2h-stop-btn', 'Dừng');
        pStopBtn.type = 'button';
        pStopBtn.disabled = true;
        pStopBtn.addEventListener('click', function () {
          pStopBtn.disabled = true;
          client.stopH2hCage(role).catch(onError);
        });
        stopEntries.push({ btn: pStopBtn, allowed: isUnlockedForMe });

        pControls.appendChild(pSpinBtn);
        pControls.appendChild(pStopBtn);
        cagePanel.appendChild(pControls);
      }

      // Player 2 card
      const p2Card = createEl(
        'div',
        'h2h-player-ball-card' + (cage.revealedPlayer2 ? ' opened' : '')
      );
      p2Card.appendChild(createEl('div', 'h2h-ball-label', getPlayerName(state, 'player2')));
      p2Card.appendChild(
        createEl(
          'div',
          'h2h-ball-value mono',
          cage.revealedPlayer2 ? formatScore(cage.revealedPlayer2.value) : '—'
        )
      );

      layout.appendChild(p1Card);
      layout.appendChild(cagePanel);
      layout.appendChild(p2Card);
      wrapper.appendChild(layout);
      container.appendChild(wrapper);

      mountAndSyncH2h3D(cage, { readoutEl: readout, stopEntries: stopEntries });
      return;
    }

    // =====================================
    // Sub-view 2: VIEW CÂU HỎI (3 Rows)
    // =====================================
    if (!qList.length) {
      if (!isViewer) {
        wrapper.appendChild(createEl('div', 'tt-empty', 'Chưa có câu hỏi cho phần Đối đầu.'));
      }
      container.appendChild(wrapper);
      return;
    }

    const buzzed = h2h.buzzedPlayers || [];
    const winnerText =
      h2h.buzzerWinner === 'player1'
        ? getPlayerName(state, 'player1') + ' bấm chuông!'
        : h2h.buzzerWinner === 'player2'
          ? getPlayerName(state, 'player2') + ' bấm chuông!'
          : h2h.bellOpen
            ? 'Chuông đang mở'
            : 'Chuông đang khóa';

    const stage = createEl('div', 'h2h-question-stage');

    if (isController || isHost) {
      const bellBar = createEl(
        'div',
        'h2h-bell-status' + (h2h.buzzerWinner ? ' winner' : h2h.bellOpen ? ' open' : '')
      );
      bellBar.appendChild(createEl('span', '', winnerText));
      const lockedNames = buzzed
        .map(function (p) {
          return getPlayerName(state, p);
        })
        .join(', ');
      bellBar.appendChild(
        createEl('span', 'mono', lockedNames ? 'Đã bấm: ' + lockedNames : 'Chưa ai bấm')
      );
      stage.appendChild(bellBar);
    }

    if (!isController && !h2h.questionVisible) {
      if (isPlayer) {
        const bellBtn = createEl('button', 'h2h-bell-btn', 'Chuông');
        bellBtn.type = 'button';
        const hasBuzzed = buzzed.indexOf(role) !== -1;
        const canBuzz = Boolean(h2h.bellOpen) && !h2h.buzzerWinner && !hasBuzzed;
        bellBtn.disabled = !canBuzz;
        if (h2h.buzzerWinner === role) {
          bellBtn.className = 'h2h-bell-btn winner';
        }
        bellBtn.textContent = 'Chuông';
        bellBtn.addEventListener('click', function () {
          if (!client) return;
          bellBtn.disabled = true;
          client.buzzH2h(role).catch(onError);
        });
        stage.appendChild(bellBtn);
      }
      wrapper.appendChild(stage);
      container.appendChild(wrapper);
      return;
    }

    const qIdx = Math.max(0, Math.min(h2h.selectedQuestionIndex || 0, qList.length - 1));
    const q = qList[qIdx];

    // Row 1: Question Box
    const qBox = createEl('div', 'h2h-q-box');
    qBox.setAttribute('data-autofit-box', '1');
    qBox.setAttribute('data-max-lines', '5');
    qBox.setAttribute('data-max-px', isViewer ? '28' : '22');
    qBox.setAttribute('data-min-px', '10');
    qBox.appendChild(createEl('span', 'tt-fit-text', q.question));
    stage.appendChild(qBox);

    const h2hWrongAnswers = Array.isArray(h2h.wrongAnswers) ? h2h.wrongAnswers : [];

    function makeAnsBox(optIdx) {
      const optNum = optIdx + 1;
      const isCorrect = optNum === q.correctIndex;
      const isSelected = h2h.selectedAnswer === optNum;
      const isWrong = h2hWrongAnswers.indexOf(optNum) !== -1;
      let stateClass = '';
      if (h2h.revealed) {
        stateClass = isCorrect ? ' correct' : ' wrong';
      } else if (isWrong) {
        stateClass = ' wrong';
      } else if (isSelected) {
        stateClass = ' selected';
      }
      const tag = isController ? 'button' : 'div';
      const box = createEl(tag, 'h2h-ans-box' + stateClass);
      if (isController) {
        box.type = 'button';
        box.addEventListener('click', function () {
          client.selectH2hAnswer(isSelected ? null : optNum).catch(onError);
        });
      }
      box.setAttribute('data-autofit-box', '1');
      box.setAttribute('data-max-lines', '5');
      box.setAttribute('data-max-px', isViewer ? '24' : '20');
      box.setAttribute('data-min-px', '10');
      box.appendChild(createEl('span', 'tt-fit-text', q.options[optIdx] || ''));
      return box;
    }

    // Row 2: Answers 1 & 2
    const row2 = createEl('div', 'h2h-ans-row');
    row2.appendChild(makeAnsBox(0));
    row2.appendChild(makeAnsBox(1));
    stage.appendChild(row2);

    // Row 3: Answers 3 & 4
    const row3 = createEl('div', 'h2h-ans-row');
    row3.appendChild(makeAnsBox(2));
    row3.appendChild(makeAnsBox(3));
    stage.appendChild(row3);

    // Player Buzzer button
    if (isPlayer) {
      const hasBuzzed = buzzed.indexOf(role) !== -1;
      const isWinner = h2h.buzzerWinner === role;
      const canBuzz = Boolean(h2h.bellOpen) && !h2h.buzzerWinner && !hasBuzzed;
      const bellBtn = createEl('button', 'h2h-bell-btn' + (isWinner ? ' winner' : ''), 'Chuông');
      bellBtn.type = 'button';
      bellBtn.disabled = !canBuzz;
      bellBtn.addEventListener('click', function () {
        if (!client) return;
        bellBtn.disabled = true;
        client.buzzH2h(role).catch(onError);
      });
      stage.appendChild(bellBtn);
    }

    if (isController || isHost) {
      const note = createEl('div', 'tt-host-note');
      note.appendChild(
        createEl('div', 'tt-host-note-title', 'Đáp án đúng: Đáp án ' + q.correctIndex)
      );
      if (q.explanation) {
        note.appendChild(createEl('div', '', q.explanation));
      }
      stage.appendChild(note);
    }

    wrapper.appendChild(stage);
    container.appendChild(wrapper);
    fitAllChallengeBoxes(container);
  }

  // ============================================
  // VÒNG 4: LỰA CHỌN THÔNG MINH (70% 4 vertical Q&A boxes + 30% 15-rung ladder & clock)
  // ============================================
  const SMARTCHOICE_PRIZES = [
    1000, 1500, 2000, 2500, 3000,
    4000, 5000, 6000, 8000, 10000,
    12000, 14000, 16000, 18000, 20000,
  ];
  let smartChoiceTickId = null;

  function stopSmartChoiceTick() {
    if (smartChoiceTickId) {
      clearInterval(smartChoiceTickId);
      smartChoiceTickId = null;
    }
  }

  function startSmartChoiceTick(state, clockEl) {
    stopSmartChoiceTick();
    if (!clockEl) return;
    const sc = (state && state.smartchoice) || {};

    function updateClock() {
      if (!sc.timerRunning || !sc.timerEndsAt) {
        if (sc.timerStartedAt && sc.timerEndsAt && Date.now() + serverClockOffsetMs >= sc.timerEndsAt) {
          clockEl.textContent = '0';
        } else {
          clockEl.textContent = '10';
        }
        return false;
      }

      const nowServer = Date.now() + serverClockOffsetMs;
      const remainMs = Math.max(0, sc.timerEndsAt - nowServer);
      clockEl.textContent = remainMs <= 0 ? '0' : String(Math.ceil(remainMs / 1000));
      if (remainMs <= 0) {
        stopSmartChoiceTick();
        return false;
      }
      return true;
    }

    if (updateClock()) {
      smartChoiceTickId = setInterval(updateClock, 50);
    }
  }

  function renderSmartChoiceView(container, state, options) {
    if (!container) return;
    stopSmartChoiceTick();

    const role = (options && options.role) || 'viewer';
    const isController = role === 'controller';
    const isHost = role === 'host';
    const isViewer = role === 'viewer';
    const client = options && options.client;
    const onError = (options && options.onError) || function () {};

    if (state && typeof state.serverNow === 'number') {
      serverClockOffsetMs = state.serverNow - Date.now();
    }

    const sc = (state && state.smartchoice) || {
      selectedQuestionIndex: 0,
      currentLevel: 0,
      statuses: Array(15).fill('default'),
      questionVisible: false,
      selectedAnswer: null,
      wrongAnswers: [],
      timerRunning: false,
      timerStartedAt: null,
      timerEndsAt: null,
      revealed: false,
    };
    const statuses = Array.isArray(sc.statuses) ? sc.statuses : Array(15).fill('default');
    const currentLevel = Math.max(0, Math.min(14, sc.currentLevel || 0));
    const list = (state && state.questions && state.questions.smartchoice) || [];
    const viewerGraphicsVisible = !state || state.viewerGraphicsVisible !== false;

    container.textContent = '';

    const wrapper = createEl('div', 'sc-wrapper');

    // Controller toolbar (all requested buttons)
    if (isController && client) {
      const toolbar = createEl('div', 'sc-toolbar');
      const leftGroup = createEl('div', 'sc-toolbar-group');

      const showBtn = createEl('button', '', 'Hiện câu hỏi');
      showBtn.type = 'button';
      showBtn.disabled = !list.length || Boolean(sc.questionVisible);
      showBtn.addEventListener('click', function () {
        client.setSmartChoiceShowQuestion(true).catch(onError);
      });

      const timerBtn = createEl('button', '', '10 giây');
      timerBtn.type = 'button';
      timerBtn.disabled = !list.length || !sc.questionVisible;
      timerBtn.addEventListener('click', function () {
        client.startSmartChoiceTimer().catch(onError);
      });

      const checkBtn = createEl('button', '', 'Đúng hay sai');
      checkBtn.type = 'button';
      checkBtn.disabled =
        !list.length ||
        !sc.questionVisible ||
        sc.selectedAnswer === null ||
        sc.selectedAnswer === undefined;
      checkBtn.addEventListener('click', function () {
        const currentQ = list.length
          ? list[Math.max(0, Math.min(sc.selectedQuestionIndex || 0, list.length - 1))]
          : null;
        if (!currentQ || sc.selectedAnswer === null || sc.selectedAnswer === undefined) {
          return;
        }
        const isCorrect = sc.selectedAnswer === currentQ.correctIndex;
        const result = isCorrect ? 'correct' : 'wrong';
        const file = isCorrect ? 'Đúng.mp3' : 'Sai.mp3';
        client
          .judgeSmartChoice(result)
          .then(function () {
            if (client && typeof client.playAudio === 'function') {
              client.playAudio(file, { channel: 'sfx', loop: false }).catch(function () {});
            }
          })
          .catch(onError);
      });

      const revealBtn = createEl(
        'button',
        '',
        sc.revealed ? 'Ẩn đáp án đúng' : 'Hiện đáp án đúng'
      );
      revealBtn.type = 'button';
      revealBtn.disabled = !list.length || !sc.questionVisible;
      revealBtn.addEventListener('click', function () {
        const nextRevealed = !sc.revealed;
        client
          .setSmartChoiceReveal(nextRevealed)
          .then(function () {
            if (nextRevealed && client && typeof client.playAudio === 'function') {
              client.playAudio('Đúng.mp3', { channel: 'sfx', loop: false }).catch(function () {});
            }
          })
          .catch(onError);
      });

      const closeBtn = createEl('button', '', 'Đóng câu hỏi');
      closeBtn.type = 'button';
      closeBtn.disabled = !sc.questionVisible;
      closeBtn.addEventListener('click', function () {
        client.setSmartChoiceShowQuestion(false).catch(onError);
      });

      const nextBtn = createEl('button', '', 'Câu hỏi mới');
      nextBtn.type = 'button';
      nextBtn.disabled = !list.length;
      nextBtn.addEventListener('click', function () {
        client.nextSmartChoiceQuestion().catch(onError);
      });

      const graphicsBtn = createEl(
        'button',
        '',
        viewerGraphicsVisible ? 'Ẩn đồ họa' : 'Hiện đồ họa'
      );
      graphicsBtn.type = 'button';
      graphicsBtn.addEventListener('click', function () {
        client.setViewerGraphicsVisible(!viewerGraphicsVisible).catch(onError);
      });

      leftGroup.appendChild(showBtn);
      leftGroup.appendChild(timerBtn);
      leftGroup.appendChild(checkBtn);
      leftGroup.appendChild(revealBtn);
      leftGroup.appendChild(closeBtn);
      leftGroup.appendChild(nextBtn);
      leftGroup.appendChild(graphicsBtn);
      toolbar.appendChild(leftGroup);
      wrapper.appendChild(toolbar);
    }

    // 70% Left / 30% Right layout
    const body = createEl('div', 'sc-body');

    // LEFT 70%: 4 vertical boxes (Question + 3 Options)
    const leftCol = createEl('div', 'sc-left');
    const qIdx = list.length ? Math.max(0, Math.min(sc.selectedQuestionIndex || 0, list.length - 1)) : -1;
    const q = qIdx >= 0 ? list[qIdx] : null;
    const showQa = Boolean(q) && (isController || Boolean(sc.questionVisible));

    if (!list.length) {
      if (!isViewer) {
        leftCol.appendChild(
          createEl('div', 'tt-empty', 'Chưa có câu hỏi cho phần Lựa chọn thông minh.')
        );
      }
    } else if (showQa) {
      const qaStack = createEl('div', 'sc-qa-stack');

      const qBox = createEl('div', 'sc-question-box');
      qBox.setAttribute('data-autofit-box', '1');
      qBox.setAttribute('data-max-lines', '6');
      qBox.setAttribute('data-max-px', isViewer ? '20' : '24');
      qBox.setAttribute('data-min-px', '10');
      qBox.appendChild(createEl('span', 'tt-fit-text', q.question));
      qaStack.appendChild(qBox);

      const scWrongAnswers = Array.isArray(sc.wrongAnswers) ? sc.wrongAnswers : [];

      [0, 1, 2].forEach(function (optIdx) {
        const optNum = optIdx + 1;
        const optText = (q.options && q.options[optIdx]) || '';
        const isCorrect = optNum === q.correctIndex;
        const isSelected = sc.selectedAnswer === optNum;
        const isWrong = scWrongAnswers.indexOf(optNum) !== -1;
        let cls = 'sc-option-box';
        if (sc.revealed) {
          cls += isCorrect ? ' correct' : ' wrong';
        } else if (isWrong) {
          cls += ' wrong';
        } else if (isSelected) {
          cls += ' selected';
        }
        const tag = isController && client ? 'button' : 'div';
        const optBox = createEl(tag, cls);
        if (isController && client) {
          optBox.type = 'button';
          optBox.addEventListener('click', function () {
            client.selectSmartChoiceAnswer(isSelected ? null : optNum).catch(onError);
          });
        }
        optBox.appendChild(createEl('span', 'sc-opt-letter mono', LETTER_LIST[optIdx]));
        const optBody = createEl('div', 'sc-option-body');
        optBody.setAttribute('data-autofit-box', '1');
        optBody.setAttribute('data-max-lines', '4');
        optBody.setAttribute('data-max-px', isViewer ? '17' : '20');
        optBody.setAttribute('data-min-px', '10');
        optBody.appendChild(createEl('span', 'tt-fit-text', optText));
        optBody.style.width = '100%';
        optBox.appendChild(optBody);
        qaStack.appendChild(optBox);
      });

      leftCol.appendChild(qaStack);

      if (isController || isHost) {
        const note = createEl('div', 'tt-host-note');
        note.appendChild(
          createEl(
            'div',
            'tt-host-note-title',
            'Đáp án đúng: ' + formatOptionLetter(q.correctIndex)
          )
        );
        if (q.explanation) {
          note.appendChild(createEl('div', '', q.explanation));
        }
        leftCol.appendChild(note);
      }
    }

    body.appendChild(leftCol);

    // RIGHT 30%: 15 ascending prize rungs (20.000 at top -> 1.000 at bottom) + Clock below 1.000
    const rightCol = createEl('div', 'sc-right');
    const ladder = createEl('div', 'sc-ladder');

    for (let i = SMARTCHOICE_PRIZES.length - 1; i >= 0; i -= 1) {
      const val = SMARTCHOICE_PRIZES[i];
      const st = statuses[i] || 'default';
      let cls = 'sc-rung mono';
      if (st === 'correct') cls += ' correct';
      else if (st === 'wrong') cls += ' wrong';
      if (i === currentLevel) cls += ' active';

      if (isController && client) {
        const btn = createEl('button', cls + ' sc-rung-btn', formatScore(val));
        btn.type = 'button';
        btn.addEventListener('click', (function (lvl) {
          return function () {
            client.selectSmartChoiceLevel(lvl).catch(onError);
          };
        })(i));
        ladder.appendChild(btn);
      } else {
        ladder.appendChild(createEl('div', cls, formatScore(val)));
      }
    }

    rightCol.appendChild(ladder);

    const clockEl = createEl('div', 'sc-clock-box mono', '10');
    rightCol.appendChild(clockEl);

    body.appendChild(rightCol);
    wrapper.appendChild(body);
    container.appendChild(wrapper);

    fitAllChallengeBoxes(container);
    startSmartChoiceTick(state, clockEl);
  }

  let resizeTimer = null;
  window.addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      fitAllChallengeBoxes(document);
    }, 50);
  });

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      fitAllChallengeBoxes(document);
    });
  }

  function createRealtimeClient(options) {
    const role = (options && options.role) || 'viewer';
    const onState = (options && options.onState) || function () {};
    const onAuthError = (options && options.onAuthError) || function () {};
    const autoConnect = !(options && options.autoConnect === false);
    const initialParams = getRoomParams();
    let roomId =
      options && typeof options.roomId === 'string'
        ? options.roomId.trim()
        : initialParams.roomId;
    let auth =
      options && typeof options.auth === 'string'
        ? options.auth.trim()
        : initialParams.auth;
    let ws = null;
    let reconnectDelay = 500;
    let reconnectTimer = null;
    let destroyed = false;
    let authRejected = false;
    let sbAudio = null;
    let clientSfxAudio = null;
    let pendingSbPayload = null;
    const shouldPlayAudio = role !== 'controller';

    function getAuthHeaders(extra) {
      const headers = Object.assign({}, extra || {});
      if (roomId) headers['x-room-id'] = roomId;
      headers['x-role'] = role;
      if (auth) headers['x-room-auth'] = auth;
      return headers;
    }

    function buildRoomQuery() {
      const params = new URLSearchParams();
      params.set('role', role);
      if (roomId) params.set('roomid', roomId);
      if (auth) params.set('auth', auth);
      return params.toString();
    }

    function stopClientAudio(channel) {
      if (channel === 'soundboard' || channel === 'all') {
        pendingSbPayload = null;
        if (sbAudio) {
          sbAudio.pause();
          sbAudio.currentTime = 0;
          sbAudio = null;
        }
      }
      if (channel === 'sfx' || channel === 'all') {
        if (clientSfxAudio) {
          clientSfxAudio.pause();
          clientSfxAudio.currentTime = 0;
          clientSfxAudio = null;
        }
      }
    }

    function playClientAudio(payload) {
      if (!shouldPlayAudio || !payload || !payload.file) return;
      const channel = payload.channel === 'sfx' ? 'sfx' : 'soundboard';
      const url = '/audio/' + encodeURIComponent(payload.file);
      try {
        if (channel === 'soundboard') {
          if (sbAudio) {
            sbAudio.pause();
            sbAudio.currentTime = 0;
          }
          const audio = new Audio(url);
          audio.loop = Boolean(payload.loop);
          sbAudio = audio;
          pendingSbPayload = null;
          const p = audio.play();
          if (p && typeof p.catch === 'function') {
            p.catch(function (err) {
              if (err && err.name === 'NotAllowedError' && sbAudio === audio) {
                pendingSbPayload = payload;
              }
            });
          }
        } else {
          if (clientSfxAudio) {
            clientSfxAudio.pause();
            clientSfxAudio.currentTime = 0;
          }
          const audio = new Audio(url);
          clientSfxAudio = audio;
          const p = audio.play();
          if (p && typeof p.catch === 'function') {
            p.catch(function () {});
          }
        }
      } catch {
        // Ignore audio playback errors
      }
    }

    function retryPendingAudio() {
      if (shouldPlayAudio && pendingSbPayload) {
        const payload = pendingSbPayload;
        pendingSbPayload = null;
        playClientAudio(payload);
      }
    }

    if (shouldPlayAudio) {
      document.addEventListener('pointerdown', retryPendingAudio, { passive: true });
      document.addEventListener('keydown', retryPendingAudio, { passive: true });
    }

    function fetchState() {
      if (!roomId) {
        return Promise.resolve(null);
      }
      return fetch('/api/state?' + buildRoomQuery(), {
        cache: 'no-store',
        headers: getAuthHeaders(),
      })
        .then(function (res) {
          return res.json().then(function (data) {
            if (!res.ok) {
              const msg = (data && data.error) || 'Không thể tải trạng thái phòng.';
              if (res.status === 401 || res.status === 403 || res.status === 404) {
                authRejected = true;
                onAuthError(msg);
              }
              throw new Error(msg);
            }
            authRejected = false;
            onState(data);
            return data;
          });
        })
        .catch(function () {
          return null;
        });
    }

    function connect() {
      if (destroyed || authRejected || !roomId) return;
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = protocol + '//' + window.location.host + '/ws?' + buildRoomQuery();
      const thisSocketRoom = roomId;
      let socket = null;
      try {
        socket = new WebSocket(url);
        ws = socket;
      } catch {
        scheduleReconnect();
        return;
      }

      socket.addEventListener('open', function () {
        if (ws !== socket) return;
        reconnectDelay = 500;
      });

      socket.addEventListener('message', function (event) {
        if (ws !== socket || roomId !== thisSocketRoom) return;
        try {
          const msg = JSON.parse(event.data);
          if (!msg || !msg.event) return;
          if (msg.event === 'state:init' || msg.event === 'state:updated') {
            authRejected = false;
            onState(msg.payload);
          } else if (msg.event === 'audio:play') {
            playClientAudio(msg.payload);
          } else if (msg.event === 'audio:stop') {
            stopClientAudio((msg.payload && msg.payload.channel) || 'soundboard');
          } else if (msg.event === 'room:error') {
            authRejected = true;
            onAuthError((msg.payload && msg.payload.error) || 'Không thể kết nối phòng chơi.');
          }
        } catch {
          // Ignore invalid JSON message
        }
      });

      socket.addEventListener('close', function (ev) {
        if (ws !== socket) return;
        if (ev && (ev.code === 4001 || ev.code === 4004)) {
          authRejected = true;
          return;
        }
        scheduleReconnect();
      });

      socket.addEventListener('error', function () {
        if (ws === socket && socket.readyState === WebSocket.OPEN) {
          socket.close();
        }
      });
    }

    function scheduleReconnect() {
      if (destroyed || authRejected || !roomId || reconnectTimer) return;
      reconnectTimer = setTimeout(function () {
        reconnectTimer = null;
        reconnectDelay = Math.min(reconnectDelay * 2, 5000);
        connect();
      }, reconnectDelay);
    }

    function postRawJson(endpoint, body) {
      return fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
      }).then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) {
            throw new Error((data && data.error) || 'Yêu cầu thất bại.');
          }
          return data;
        });
      });
    }

    function postJson(endpoint, body) {
      if (!roomId) {
        return Promise.reject(new Error('Vui lòng tạo phòng hoặc vào lại phòng trước.'));
      }
      const sep = endpoint.indexOf('?') === -1 ? '?' : '&';
      return fetch(endpoint + sep + buildRoomQuery(), {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) {
            const msg = (data && data.error) || 'Yêu cầu thất bại.';
            if (res.status === 401 || res.status === 403 || res.status === 404) {
              authRejected = true;
              onAuthError(msg);
            }
            throw new Error(msg);
          }
          onState(data);
          return data;
        });
      });
    }

    function setRoom(nextRoomId, nextAuth) {
      roomId = String(nextRoomId || '').trim();
      auth = String(nextAuth || '').trim();
      authRejected = false;
      reconnectDelay = 500;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws) {
        try {
          const oldWs = ws;
          ws = null;
          oldWs.close();
        } catch {
          ws = null;
        }
      }
      stopClientAudio('all');
      if (roomId) {
        connect();
      }
    }

    function createRoom() {
      return postRawJson('/api/rooms/create', {});
    }

    function rejoinRoom(code) {
      return postRawJson('/api/rooms/rejoin', { roomId: String(code || '').trim() });
    }

    function setView(view) {
      return postJson('/api/view', { view: view });
    }

    function adjustScore(player, delta) {
      return postJson('/api/score', { player: player, delta: delta });
    }

    function setScore(player, value) {
      return postJson('/api/score/set', { player: player, value: value });
    }

    function setPlayerNames(player1, player2) {
      return postJson('/api/players/names', { player1: player1, player2: player2 });
    }

    function playAudio(file, options) {
      const opts = options || {};
      return postJson('/api/audio/play', {
        file: file,
        channel: opts.channel === 'sfx' ? 'sfx' : 'soundboard',
        loop: Boolean(opts.loop),
      });
    }

    function stopAudio(channel) {
      return postJson('/api/audio/stop', {
        channel: channel || 'soundboard',
      });
    }

    function setViewerGraphicsVisible(visible) {
      return postJson('/api/viewer/graphics', { visible: Boolean(visible) });
    }

    function setChallengeSubView(subView) {
      return postJson('/api/challenge/subview', { subView: subView });
    }

    function setChallengeTopicIndex(topicIndex) {
      return postJson('/api/challenge/topic-index', { topicIndex: topicIndex });
    }

    function setChallengeQuestionIndex(index) {
      return postJson('/api/challenge/question-index', { index: index });
    }

    function setChallengeAnswer(answer) {
      return postJson('/api/challenge/select-answer', { answer: answer });
    }

    function setChallengeReveal(revealed) {
      return postJson('/api/challenge/reveal', { revealed: revealed });
    }

    function setUntangleShowQuestion(visible) {
      return postJson('/api/untangle/show-question', { visible: Boolean(visible) });
    }

    function startUntangleTimer() {
      return postJson('/api/untangle/start-timer', {});
    }

    function setUntangleReveal(revealed) {
      return postJson('/api/untangle/reveal', { revealed: Boolean(revealed) });
    }

    function nextUntangleQuestion() {
      return postJson('/api/untangle/next-question', {});
    }

    function submitUntangleAnswer(player, option) {
      return postJson('/api/untangle/answer', { player: player, option: option });
    }

    function stealScore(thief, amount) {
      return postJson('/api/score/steal', { thief: thief, amount: amount });
    }

    function setH2hSubView(subView) {
      return postJson('/api/h2h/subview', { subView: subView });
    }

    function spinH2hCage(actor) {
      return postJson('/api/h2h/spin', { actor: actor || role });
    }

    function stopH2hCage(actor) {
      return postJson('/api/h2h/stop', { actor: actor || role });
    }

    function openH2hPlayer(player, open) {
      const payload = { player: player };
      if (typeof open === 'boolean') payload.open = open;
      return postJson('/api/h2h/open-player', payload);
    }

    function resetH2hCage() {
      return postJson('/api/h2h/reset-cage', {});
    }

    function setH2hShowQuestion(visible) {
      return postJson('/api/h2h/show-question', { visible: Boolean(visible) });
    }

    function nextH2hQuestion() {
      return postJson('/api/h2h/next-question', {});
    }

    function selectH2hAnswer(answer) {
      return postJson('/api/h2h/select-answer', { answer: answer });
    }

    function checkH2hAnswer() {
      return postJson('/api/h2h/check-answer', {});
    }

    function setH2hReveal(revealed) {
      return postJson('/api/h2h/reveal', { revealed: Boolean(revealed) });
    }

    function controlH2hBell(action) {
      return postJson('/api/h2h/bell', { action: action });
    }

    function buzzH2h(player) {
      return postJson('/api/h2h/buzz', { player: player });
    }

    function setSmartChoiceShowQuestion(visible) {
      return postJson('/api/smartchoice/show-question', { visible: Boolean(visible) });
    }

    function startSmartChoiceTimer() {
      return postJson('/api/smartchoice/start-timer', {});
    }

    function judgeSmartChoice(result) {
      return postJson('/api/smartchoice/judge', { result: result });
    }

    function setSmartChoiceReveal(revealed) {
      return postJson('/api/smartchoice/reveal', { revealed: Boolean(revealed) });
    }

    function nextSmartChoiceQuestion() {
      return postJson('/api/smartchoice/next-question', {});
    }

    function selectSmartChoiceLevel(level) {
      return postJson('/api/smartchoice/select-level', { level: level });
    }

    function selectSmartChoiceAnswer(answer) {
      return postJson('/api/smartchoice/select-answer', { answer: answer });
    }

    function importExcelFile(file) {
      return new Promise(function (resolve, reject) {
        if (!file) {
          reject(new Error('Chưa chọn file Excel.'));
          return;
        }
        const reader = new FileReader();
        reader.onload = function () {
          try {
            const bytes = new Uint8Array(reader.result);
            let binary = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            const base64 = btoa(binary);
            postJson('/api/import-excel', { fileName: file.name, base64: base64 })
              .then(resolve)
              .catch(reject);
          } catch (err) {
            reject(err);
          }
        };
        reader.onerror = function () {
          reject(new Error('Không thể đọc file đã chọn.'));
        };
        reader.readAsArrayBuffer(file);
      });
    }

    if (autoConnect) {
      if (!roomId) {
        onAuthError('Thiếu mã phòng trên đường dẫn (?roomid=...).');
      } else {
        fetchState();
        connect();
      }
    }

    return {
      getRoomId: function () {
        return roomId;
      },
      getAuth: function () {
        return auth;
      },
      setRoom: setRoom,
      createRoom: createRoom,
      rejoinRoom: rejoinRoom,
      fetchState: fetchState,
      setView: setView,
      adjustScore: adjustScore,
      setScore: setScore,
      setPlayerNames: setPlayerNames,
      playAudio: playAudio,
      stopAudio: stopAudio,
      setViewerGraphicsVisible: setViewerGraphicsVisible,
      setChallengeSubView: setChallengeSubView,
      setChallengeTopicIndex: setChallengeTopicIndex,
      setChallengeQuestionIndex: setChallengeQuestionIndex,
      setChallengeAnswer: setChallengeAnswer,
      setChallengeReveal: setChallengeReveal,
      setUntangleShowQuestion: setUntangleShowQuestion,
      startUntangleTimer: startUntangleTimer,
      setUntangleReveal: setUntangleReveal,
      nextUntangleQuestion: nextUntangleQuestion,
      submitUntangleAnswer: submitUntangleAnswer,
      stealScore: stealScore,
      setH2hSubView: setH2hSubView,
      spinH2hCage: spinH2hCage,
      stopH2hCage: stopH2hCage,
      openH2hPlayer: openH2hPlayer,
      resetH2hCage: resetH2hCage,
      setH2hShowQuestion: setH2hShowQuestion,
      nextH2hQuestion: nextH2hQuestion,
      selectH2hAnswer: selectH2hAnswer,
      checkH2hAnswer: checkH2hAnswer,
      setH2hReveal: setH2hReveal,
      controlH2hBell: controlH2hBell,
      buzzH2h: buzzH2h,
      setSmartChoiceShowQuestion: setSmartChoiceShowQuestion,
      startSmartChoiceTimer: startSmartChoiceTimer,
      judgeSmartChoice: judgeSmartChoice,
      setSmartChoiceReveal: setSmartChoiceReveal,
      nextSmartChoiceQuestion: nextSmartChoiceQuestion,
      selectSmartChoiceLevel: selectSmartChoiceLevel,
      selectSmartChoiceAnswer: selectSmartChoiceAnswer,
      importExcelFile: importExcelFile,
      destroy: function () {
        destroyed = true;
        stopClientAudio('all');
        if (shouldPlayAudio) {
          document.removeEventListener('pointerdown', retryPendingAudio);
          document.removeEventListener('keydown', retryPendingAudio);
        }
        if (reconnectTimer) clearTimeout(reconnectTimer);
        if (ws) ws.close();
      },
    };
  }

  window.SNNN = {
    disableDevTools: disableDevTools,
    VIEW_LIST: VIEW_LIST,
    VIEW_LABELS: VIEW_LABELS,
    NAV_PAGES: NAV_PAGES,
    createEl: createEl,
    formatScore: formatScore,
    getPlayerName: getPlayerName,
    playSfx: playSfx,
    getRoomParams: getRoomParams,
    buildScreenUrl: buildScreenUrl,
    showRoomLockScreen: showRoomLockScreen,
    renderNavGroup: renderNavGroup,
    fitAllChallengeBoxes: fitAllChallengeBoxes,
    renderChallengeView: renderChallengeView,
    renderUntangleView: renderUntangleView,
    stopUntangleTick: stopUntangleTick,
    renderHeadToHeadView: renderHeadToHeadView,
    stopH2hAnim: stopH2hAnim,
    renderSmartChoiceView: renderSmartChoiceView,
    stopSmartChoiceTick: stopSmartChoiceTick,
    createRealtimeClient: createRealtimeClient,
  };
})();
