// 当前交付成果和预览。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  function renderModalAiOutput(task) {
    const run = U.getCurrentSuccessfulExecution(task);
    const delivery = U.resolveRunDelivery(task, run);
    const imageFiles = (delivery && Array.isArray(delivery.files))
      ? delivery.files.filter(function (fp) {
        return /\.(?:png|jpe?g|webp|gif)$/i.test(String(fp || ''));
      })
      : [];
    const audioFiles = (delivery && Array.isArray(delivery.files))
      ? delivery.files.filter(function (fp) {
        return /\.(?:wav|mp3|ogg|m4a)$/i.test(String(fp || ''));
      })
      : [];
    const videoFiles = (delivery && Array.isArray(delivery.files))
      ? delivery.files.filter(function (fp) {
        return /\.(?:mp4|webm|mov)$/i.test(String(fp || ''));
      })
      : [];
    const baseOrigin = (global.location && global.location.protocol === 'file:')
      ? 'http://127.0.0.1:8765'
      : '';

    if (els.modalImagePreviewWrap && els.modalImagePreviewGrid) {
      els.modalImagePreviewGrid.innerHTML = '';
      if (imageFiles.length > 0 && delivery && delivery.workspaceDir && delivery.folderName) {
        imageFiles.forEach(function (relFile) {
          const encodedPath = ['workspaces', delivery.workspaceDir, 'outputs', delivery.folderName]
            .concat(String(relFile).split('/'))
            .map(function (seg) { return encodeURIComponent(seg); })
            .join('/');
          const imgUrl = baseOrigin + '/' + encodedPath;
          const shortName = String(relFile).replace(/^结果展示\//, '');

          const cardLink = document.createElement('a');
          cardLink.className = 'modal-image-preview-card';
          cardLink.href = imgUrl;
          cardLink.target = '_blank';
          cardLink.rel = 'noopener';
          cardLink.title = '点击在新标签查看大图：' + shortName;

          const imgEl = document.createElement('img');
          imgEl.src = imgUrl;
          imgEl.alt = shortName;
          imgEl.loading = 'lazy';
          cardLink.appendChild(imgEl);

          const captionEl = document.createElement('span');
          captionEl.className = 'modal-image-preview-caption';
          captionEl.textContent = shortName;
          cardLink.appendChild(captionEl);

          els.modalImagePreviewGrid.appendChild(cardLink);
        });
        els.modalImagePreviewWrap.hidden = false;
      } else {
        els.modalImagePreviewWrap.hidden = true;
      }
    }

    if (els.modalAudioPreviewWrap && els.modalAudioPreviewList) {
      els.modalAudioPreviewList.innerHTML = '';
      if (audioFiles.length > 0 && delivery && delivery.workspaceDir && delivery.folderName) {
        audioFiles.forEach(function (relFile) {
          const encodedPath = ['workspaces', delivery.workspaceDir, 'outputs', delivery.folderName]
            .concat(String(relFile).split('/'))
            .map(function (seg) { return encodeURIComponent(seg); })
            .join('/');
          const audioUrl = baseOrigin + '/' + encodedPath;
          const shortName = String(relFile).replace(/^结果展示\//, '');

          const card = document.createElement('div');
          card.className = 'modal-audio-card';

          const topRow = document.createElement('div');
          topRow.className = 'modal-audio-top';
          const nameEl = document.createElement('span');
          nameEl.className = 'modal-audio-name';
          nameEl.textContent = '🎵 ' + shortName;
          const dlLink = document.createElement('a');
          dlLink.className = 'text-btn';
          dlLink.href = audioUrl;
          dlLink.target = '_blank';
          dlLink.rel = 'noopener';
          dlLink.download = shortName;
          dlLink.textContent = '下载音频';
          topRow.append(nameEl, dlLink);

          const player = document.createElement('audio');
          player.className = 'modal-audio-player';
          player.controls = true;
          player.preload = 'metadata';
          player.src = audioUrl;

          card.append(topRow, player);
          els.modalAudioPreviewList.appendChild(card);
        });
        els.modalAudioPreviewWrap.hidden = false;
      } else {
        els.modalAudioPreviewWrap.hidden = true;
      }
    }

    if (els.modalVideoPreviewWrap && els.modalVideoPreviewList) {
      els.modalVideoPreviewList.innerHTML = '';
      if (videoFiles.length > 0 && delivery && delivery.workspaceDir && delivery.folderName) {
        videoFiles.forEach(function (relFile) {
          const encodedPath = ['workspaces', delivery.workspaceDir, 'outputs', delivery.folderName]
            .concat(String(relFile).split('/'))
            .map(function (seg) { return encodeURIComponent(seg); })
            .join('/');
          const videoUrl = baseOrigin + '/' + encodedPath;
          const shortName = String(relFile).replace(/^结果展示\//, '');

          const card = document.createElement('div');
          card.className = 'modal-video-card';

          const topRow = document.createElement('div');
          topRow.className = 'modal-audio-top';
          const nameEl = document.createElement('span');
          nameEl.className = 'modal-audio-name';
          nameEl.textContent = '🎬 ' + shortName;
          const dlLink = document.createElement('a');
          dlLink.className = 'text-btn';
          dlLink.href = videoUrl;
          dlLink.target = '_blank';
          dlLink.rel = 'noopener';
          dlLink.download = shortName;
          dlLink.textContent = '下载视频';
          topRow.append(nameEl, dlLink);

          const player = document.createElement('video');
          player.className = 'modal-video-player';
          player.controls = true;
          player.preload = 'metadata';
          player.src = videoUrl;

          card.append(topRow, player);
          els.modalVideoPreviewList.appendChild(card);
        });
        els.modalVideoPreviewWrap.hidden = false;
      } else {
        els.modalVideoPreviewWrap.hidden = true;
      }
    }

    if (run && run.executorType === 'ai' && run.output) {
      const meta = Workbench.store.getModelDisplayMeta(run.model);
      els.modalAiOutputMeta.textContent =
        (run.executorName ? run.executorName + ' · ' : '') +
        (meta.shortName || run.model || 'AI') +
        ' · ' +
        U.formatTime(run.endedAt);
      els.modalAiOutputText.textContent = run.output;
      els.modalAiOutputWrap.hidden = false;
    } else {
      els.modalAiOutputText.textContent = '';
      els.modalAiOutputWrap.hidden = true;
    }
  }

  Object.assign(U, {
    renderModalAiOutput: renderModalAiOutput,
  });
})(window);
