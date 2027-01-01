const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Each song brings the colors of its cover
const SONGS = [
    { file: 'investigations', title: 'Investigations', field: '#1b1464', ink: '#ffffff', wave: '#ff4fc3' },
    { file: 'thief-in-the-night', title: 'Thief in the Night', field: '#4fc4c0', ink: '#05201f', wave: '#05403f' },
    { file: 'fluffing-a-duck', title: 'Fluffing a Duck', field: '#a3109c', ink: '#ffffff', wave: '#4be38a' },
];
let song = SONGS[0];

// Mac first for people on a Mac
if (/Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2) {
    const [windows, mac] = document.querySelectorAll('.get .button');
    windows.before(mac);
    mac.classList.remove('second');
    windows.classList.add('second');
    document.querySelector('.systems').classList.add('mac');
}

// The player
const audio = $('audio');
let analyser;
let levels;

function listen() {
    const context = new AudioContext();
    analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = .82;
    levels = new Uint8Array(analyser.frequencyBinCount);
    context.createMediaElementSource(audio).connect(analyser).connect(context.destination);
    audio.addEventListener('play', () => context.resume());
}

function choose(next) {
    song = next;
    audio.src = `songs/${song.file}.mp3`;
    $('cover').src = `songs/${song.file}.webp`;
    $('song').textContent = song.title;
    for (const button of $('songs').children) button.setAttribute('aria-pressed', button.dataset.file === song.file);
}

function play() {
    if (!analyser) listen();
    if (!audio.src) choose(song);
    for (const name of ['field', 'ink', 'wave']) root.style.setProperty(`--${name}`, song[name]);
    audio.play().catch(() => {});
}

for (const item of SONGS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.file = item.file;
    button.setAttribute('aria-label', `Play ${item.title}`);
    button.setAttribute('aria-pressed', item === song);
    const image = new Image(52, 52);
    image.src = `songs/${item.file}.webp`;
    image.alt = '';
    button.append(image);
    button.addEventListener('click', () => { choose(item); play(); });
    $('songs').append(button);
}
for (const id of ['play', 'cover']) $(id).addEventListener('click', () => (audio.paused ? play() : audio.pause()));
audio.addEventListener('ended', () => { choose(SONGS[(SONGS.indexOf(song) + 1) % SONGS.length]); play(); });
for (const type of ['play', 'pause']) {
    audio.addEventListener(type, () => {
        root.classList.toggle('playing', !audio.paused);
        $('play').setAttribute('aria-label', `${audio.paused ? 'Play' : 'Pause'} ${song.title}`);
    });
}

// The waves. They drift slowly, follow the music, and bend away from the pointer.
const canvas = $('waves');
const draw2d = canvas.getContext('2d');
const LINES = 26;
const strength = new Float32Array(LINES);
const pointer = { x: 0, y: 0, pull: 0, target: 0 };
let width = 0;
let height = 0;
let time = 0;
let last = 0;
let frame = 0;
let visible = true;

function draw() {
    draw2d.clearRect(0, 0, width, height);
    draw2d.strokeStyle = getComputedStyle(root).getPropertyValue('--wave');
    const step = Math.max(6, width / 180);
    const long = Math.max(width, 900);
    for (let i = 0; i < LINES; i++) {
        const part = i / (LINES - 1);
        const size = height * (.12 + .07 * Math.sin(time * .3 + part * 2.4)) * (1 + strength[i] * 1.3);
        draw2d.globalAlpha = .2 + .75 * part ** 2;
        draw2d.lineWidth = 1.2 + 2.2 * part + strength[i] * 2;
        draw2d.beginPath();
        for (let x = -step; x <= width + step; x += step) {
            const at = x / long * Math.PI * 2;
            let y = height * (.6 + .2 * (part - .5))
                + size * Math.sin(at * 1.5 - time * .55 + part * 1.5)
                + size * .55 * Math.sin(at * 2.7 + time * .4 - part * 2.2);
            if (pointer.pull > .01) {
                const near = Math.exp(-(((x - pointer.x) / 150) ** 2) - ((y - pointer.y) / 130) ** 2);
                y += (y < pointer.y ? -1 : 1) * near * 60 * pointer.pull;
            }
            draw2d.lineTo(x, y);
        }
        draw2d.stroke();
    }
}

function tick(now) {
    const passed = Math.min(.05, (now - last) / 1000);
    last = now;
    time += passed;
    if (analyser && !audio.paused) analyser.getByteFrequencyData(levels);
    else levels?.fill(0);
    for (let i = 0; i < LINES; i++) {
        // The low tones are at the front
        const level = levels ? levels[2 + Math.round((LINES - 1 - i) * 2.4)] / 255 : 0;
        strength[i] += (level ** 2 - strength[i]) * .22;
    }
    pointer.pull += (pointer.target - pointer.pull) * .08;
    draw();
    frame = requestAnimationFrame(tick);
}

function update() {
    cancelAnimationFrame(frame);
    if (calm.matches) draw();
    else if (visible) { last = performance.now(); frame = requestAnimationFrame(tick); }
}

const resized = new ResizeObserver(() => {
    const scale = Math.min(2, devicePixelRatio);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * scale;
    canvas.height = height * scale;
    draw2d.setTransform(scale, 0, 0, scale, 0, 0);
    draw();
});
resized.observe(canvas);
const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); });
seen.observe(canvas);
calm.addEventListener('change', update);
root.addEventListener('transitionend', () => { if (calm.matches) draw(); });
audio.addEventListener('play', () => { if (calm.matches) draw(); });

const start = document.querySelector('header');
start.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const box = canvas.getBoundingClientRect();
    pointer.x = event.clientX - box.left;
    pointer.y = event.clientY - box.top;
    pointer.target = 1;
});
start.addEventListener('pointerleave', () => { pointer.target = 0; });

// The pictures of the app
const shot = $('shot');
$('about').textContent = $('tabs').querySelector('span').textContent;
$('tabs').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    for (const other of $('tabs').children) other.setAttribute('aria-pressed', other === button);
    shot.src = `${button.dataset.shot}.webp`;
    shot.alt = button.dataset.alt;
    $('about').textContent = button.querySelector('span').textContent;
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});

// A link to a question opens it
function open() {
    const target = location.hash && document.querySelector(`details${location.hash}`);
    if (target) target.open = true;
}
addEventListener('hashchange', open);
document.querySelector('a[href="#spotify"]').addEventListener('click', () => { $('spotify').open = true; });
open();
