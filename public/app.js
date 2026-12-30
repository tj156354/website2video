const $ = id => document.getElementById(id);
const form = $('generator');
const input = $('url');
const submit = $('submit');
const video = $('preview');
const status = $('notice');
const tag = $('stage-tag');
let timer;
let attempts = 0;
const stageText = {
  extracting: ['Reading the product page', 'Finding the main message, distinct features, and usable product images.'],
  rendering: ['Putting the video together', 'Composing scenes, syncing the music, and encoding the 1080p video.'],
  checking: ['Checking the files', 'Verifying that the video, cover, and caption are ready to download.'],
};

function hideResult() {
  if (!video.hidden) {
    video.pause();
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.load();
  }
  video.hidden = true;
  $('placeholder').hidden = false;
  $('delivery').hidden = true;
  $('expiry').hidden = true;
}

function setNotice(message, error) {
  status.hidden = !message;
  if (status.textContent !== message) status.textContent = message;
  status.classList.toggle('error', Boolean(error));
}

function display(job) {
  const process = stageText[job.stage];
  submit.disabled = Boolean(process);
  $('work-context').textContent = job.product || job.domain || '24 seconds · 1080p · Music included';
  if (process) {
    hideResult();
    tag.textContent = 'In progress';
    tag.dataset.kind = 'working';
    $('preview-title').textContent = process[0];
    $('preview-desc').textContent = process[1];
    setNotice(process[0], false);
  } else if (job.stage === 'ready') {
    const base = `/api/jobs/${encodeURIComponent(job.id)}/files/`;
    tag.textContent = 'Ready';
    tag.dataset.kind = 'ready';
    setNotice('');
    video.src = `${base}video.mp4`;
    video.poster = `${base}poster.png`;
    for (const [name, file] of [['video', 'video.mp4'], ['poster', 'poster.png'], ['caption', 'caption.txt']]) {
      $(`download-${name}`).href = `${base}${file}?download=1`;
      $(`download-${name}`).download = file;
    }
    $('placeholder').hidden = true;
    video.hidden = false;
    $('delivery').hidden = false;
    $('expiry').hidden = false;
  } else {
    hideResult();
    tag.textContent = 'Needs a new try';
    tag.dataset.kind = 'failed';
    $('preview-title').textContent = 'No video generated';
    $('preview-desc').textContent = 'Try another public product page.';
    setNotice(job.message || 'The job could not be completed.', true);
  }
}

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(7000), ...options });
  const info = await response.json();
  if (!response.ok) throw Object.assign(new Error(info.message), { status: response.status });
  return info;
}

async function poll(id) {
  try {
    const job = await jsonRequest(`/api/jobs/${encodeURIComponent(id)}`);
    attempts = 0;
    display(job);
    if (stageText[job.stage]) timer = setTimeout(() => poll(id), 1500);
  } catch (error) {
    if (!error.status && attempts++ < 3) {
      setNotice('Connection interrupted. Reconnecting…');
      timer = setTimeout(() => poll(id), 1800);
    } else display({ stage: 'failed', message: error.status ? error.message : 'Connection lost. Refresh this page to check your job again.' });
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  submit.disabled = true;
  setNotice('Submitting your product page…');
  try {
    const job = await jsonRequest('/api/jobs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: input.value.trim() }),
    });
    clearTimeout(timer);
    attempts = 0;
    history.replaceState(null, '', `?job=${job.id}`);
    display(job);
    timer = setTimeout(() => poll(job.id), 1200);
  } catch (error) {
    submit.disabled = false;
    setNotice(error.status ? error.message : 'Unable to reach the studio. Try again.', true);
  }
});

video.addEventListener('error', () => {
  if (!video.hidden) setNotice('The browser could not load this preview. Try downloading the video.', true);
});

const previous = new URLSearchParams(location.search).get('job');
if (previous) {
  submit.disabled = true;
  setNotice('Loading your job…');
  void poll(previous);
}
