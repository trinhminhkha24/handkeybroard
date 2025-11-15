// main.js: wires camera, MediaPipe Hands, and HandKeyboard
(function () {
  const videoEl = document.querySelector('.input_video');
  const canvasEl = document.querySelector('.output_canvas');
  const typedEl = document.getElementById('typedText');
  const clearBtn = document.getElementById('clearBtn');

  const keyboard = new HandKeyboard({
    canvas: canvasEl,
    onKey: (ch) => {
      // textarea
      if (ch === 'space') {
        typedEl.value += ' ';
      } else if (ch === 'backspace') {
        typedEl.value = typedEl.value.slice(0, -1);
      } else {
        typedEl.value += ch;
      }
    },
    // Layout per requirement: 4 levels per finger (top, mid, bottom, end)
    mapping: {
      Left: {
        index: ['a','b','c','d'],
        middle:['e','f','g','h'],
        ring:  ['i','j','k','l'],
        pinky: ['m','n','o','p']
      },
      Right: {
        index: ['backspace','space','.',','], // top, mid, bottom, end (column order handled per image? We'll follow per finger)
        middle:['y','z','@','!'],
        ring:  ['u','v','w','x'],
        pinky: ['j','r','s','t']
      }
    }
  });

  function onResults(results) {
    // Ensure canvas matches video size
    keyboard.resizeTo(videoEl);
    keyboard.process(results);
  }

  // Configure MediaPipe Hands
  const hands = new Hands({locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`});
  hands.setOptions({
    maxNumHands: 2,
    modelComplexity: 1,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6
  });
  hands.onResults(onResults);

  // Start camera
  const camera = new Camera(videoEl, {
    onFrame: async () => {
      await hands.send({ image: videoEl });
    },
    width: 1280,
    height: 720
  });
  camera.start();

  if (clearBtn) clearBtn.addEventListener('click', ()=>{ typedEl.value=''; });
})();
