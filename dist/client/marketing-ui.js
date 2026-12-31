'use strict';

const $ = id => document.getElementById(id);
let imageLibrary = [];
const AVAILABLE_IMAGES = new Set();
const imageUrlOf = v => !v ? '' : v.startsWith('upload/') ? '/api/marketing/image?key=' + encodeURIComponent(v.slice(7)) : '/assets/' + v;
function renderImageGrid() {
  const q = ($('imageSearch')?.value || '').trim().toLowerCase(), cat = $('imageCategory')?.value || '';
  const list = imageLibrary.filter(x => (!cat || x.category === cat) && (!q || x.label.toLowerCase().includes(q))).slice(0, 120);
  $('imageGrid').innerHTML = list.map(x => `<span class="image-cell"><button type="button" role="option" aria-selected="${$('image').value === x.value}" data-image="${escapeHtml(x.value)}"><img loading="lazy" src="${escapeHtml(x.url)}" alt=""><small>${escapeHtml(x.label)}${x.category === 'upload' && x.refs ? ' · ' + x.refs + t(' 处引用', ' refs') : ''}</small></button>${x.category === 'upload' ? `<button type="button" class="image-del" data-del-image="${escapeHtml(x.value)}" title="${t('删除这张已上传图片', 'Delete this uploaded image')}" aria-label="${t('删除图片', 'Delete image')}">✕</button>` : ''}</span>`).join('')
    || '<p class="small">' + t('没有匹配图片', 'No matching images') + '</p>';
  const sel = imageLibrary.find(x => x.value === $('image').value);
  $('imageSelected').textContent = $('image').value ? t('已选：', 'Selected: ') + (sel?.label || $('image').value) : t('未选图片（纯文字）', 'Text only');
}
async function loadImages() {
  try {
    const data = await api('images');
    imageLibrary = data.images || [];
    AVAILABLE_IMAGES.clear(); imageLibrary.forEach(x => AVAILABLE_IMAGES.add(x.value));
  } catch {}
  renderImageGrid(); updatePreview();
}
async function deleteUploadedImage(value) {
  const item = imageLibrary.find(x => x.value === value);
  if (!item || item.category !== 'upload') return;
  const confirmed = await askConfirm(t('确定删除这张已上传图片？删除后图库不再显示；被草稿或已发布内容引用的图片不能删除。', 'Delete this uploaded image? It will disappear from the library. Images referenced by drafts or posts cannot be deleted.'), t('确认删除', 'Delete'));
  if (!confirmed) return;
  try {
    const response = await fetch('/api/marketing/image/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: value.slice(7), confirm: true }) });
    const data = await response.json();
    if (!response.ok) {
      if (data.error === 'image_referenced') {
        const names = (data.campaigns || []).map(c => '「' + c.title + '」').join('、');
        toast(t('图片正被引用，无法删除：' + names + '。请先在这些内容中改图或删除内容。', 'Image is referenced by: ' + names + '. Change or delete those items first.'));
        return;
      }
      throw Error(data.error || 'request_failed');
    }
    imageLibrary = imageLibrary.filter(x => x.value !== value);
    AVAILABLE_IMAGES.delete(value);
    if ($('image').value === value) { $('image').value = ''; $('legacyImageNotice').hidden = true; }
    renderImageGrid(); updatePreview(); saveLocalDraft();
    toast(t('图片已删除', 'Image deleted'));
  } catch (error) { toast(reason(error.message)); }
}
async function uploadImage(file) {
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8000000) { toast(t('请选择 8MB 内的 JPG/PNG/WebP 图片', 'Choose a JPG/PNG/WebP under 8MB')); return; }
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.85));
    const res = await fetch('/api/marketing/image', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob });
    const j = await res.json(); if (!res.ok) throw Error(j.error || 'invalid_image');
    imageLibrary.unshift({ value: j.value, label: file.name || '已上传图片', category: 'upload', url: j.url, refs: 0 });
    AVAILABLE_IMAGES.add(j.value);
    $('image').value = j.value;
    $('legacyImageNotice').hidden = true;
    renderImageGrid(); updatePreview();
    toast(t('图片已上传并选中', 'Image uploaded and selected'));
  } catch { toast(t('上传失败，请换一张图片重试', 'Upload failed, try another image')); }
}

let lang = 'zh';
let campaigns = [];
let editingId = null;
let confirmResolver = null;
let channelStatus = null;
let initializationError = null;

const t = (zh, en) => lang === 'zh' ? zh : en;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[character]));

const targetLabels = {
  home: ['首页 / Discover', 'Discover'],
  menu: ['菜单 / Menu', 'Menu'],
  reserve: ['预约 / Reserve', 'Reserve'],
  ai: ['青瓷 / Qingci', 'Qingci'],
  member: ['会员 / Member', 'Membership'],
  tea: ['下午茶 / Afternoon tea', 'Afternoon tea']
};

const templates = {
  culture: [
    '器物里的东方 | The art of porcelain',
    '一套餐桌器物，映照着东方待客的细节与心意。欢迎在湖畔相聚，感受一餐之间的文化温度。\n\nThoughtful tableware and the traditions of hospitality invite you to slow down and share a meal at Hu Pan.',
    'venue/007.webp',
    'home'
  ],
  duck: [
    '北京烤鸭 | Peking Duck',
    '湖畔菜单中的北京烤鸭，欢迎查看菜单了解菜品详情。\n\nDiscover Peking duck on the Hu Pan menu and view the current dish details.',
    'menu/061.webp',
    'menu'
  ],
  tea: [
    '湖畔下午茶 | Afternoon Tea',
    '在水岸放慢片刻，体验东方茶文化。下午茶供应与预订请向餐厅确认。\n\nSlow down by the waterfront and explore the art of tea. Please confirm afternoon tea availability with our team.',
    'venue/043.webp',
    'reserve'
  ],
  occasion: [
    '水岸相聚 | Gather by the Creek',
    '为重要的相聚留下一席。欢迎联系湖畔团队，了解餐厅与预订安排。\n\nMake space for the moments that matter. Contact the Hu Pan team to discuss the restaurant and reservation arrangements.',
    'venue/001.webp',
    'reserve'
  ]
};

function toast(message) {
  $('toast').hidden = false;
  $('toast').textContent = message;
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => {
    $('toast').hidden = true;
  }, 4500);
}

async function api(path, body) {
  const response = await fetch('/api/marketing/' + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'request_failed');
  return data;
}

function reason(code) {
  return ({
    channel_not_configured: t('频道尚未绑定，请联系湖畔负责人。', 'Channel setup is pending.'),
    telegram_login_required: t('请在湖畔机器人中发送 /admin，从机器人打开管理后台。', 'Send /admin to the Hu Pan bot and open this Studio inside Telegram.'),
    staff_permission_denied: t('你的员工角色没有营销权限。', 'Your staff role does not have marketing permission.'),
    staff_login_required: t('请从独立员工入口登录。', 'Please sign in through the staff portal.'),
    bot_needs_channel_post_permission: t('机器人还没有频道发帖权限，请联系负责人检查频道设置。', 'The bot needs permission to post in the channel. Ask an owner to check the channel settings.'),
    bot_needs_edit_messages_permission_to_pin: t('机器人可以发帖，但还没有置顶权限。', 'The bot can post, but it does not have permission to pin messages.'),
    main_mini_app_not_enabled: t('频道导航需要先启用 Telegram 主小程序。', 'Channel navigation requires the Telegram Main Mini App to be enabled.'),
    delivery_uncertain_check_channel: t('发布结果待核实。请先检查频道，不要重复发布。', 'Delivery is unconfirmed. Check the channel before publishing again.'),
    navigation_delivery_uncertain_check_channel: t('导航发布结果待核实。请先检查频道，不要重复发布。', 'Navigation delivery is unconfirmed. Check the channel before publishing again.'),
    campaign_image_unavailable: t('这篇草稿引用的图片已不可用。请编辑草稿并选择现有图片或改为纯文字。', 'This draft uses an unavailable image. Edit it and choose an available image or text only.'),
    invalid_campaign: t('标题、正文、图片或跳转入口不符合要求。', 'Check the title, message, image and destination.'),
    already_processing: t('这项操作正在处理中，请刷新频道状态后再查看。', 'This action is already processing. Refresh the channel status before checking again.')
  })[code] || t('操作未完成，请刷新后重试。', 'The action did not complete. Refresh and try again.');
}

function updateLanguage() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  $('lang').textContent = lang === 'zh' ? 'EN' : '中文';
  document.querySelectorAll('[data-zh]').forEach(element => {
    const value = element.dataset[lang];
    if (value !== undefined) element.textContent = value;
  });
  $('composeTitle').textContent = editingId
    ? t('编辑营销草稿', 'Edit campaign draft')
    : t('创建频道内容', 'Create a channel post');
  $('saveCampaign').textContent = editingId
    ? t('保存草稿修改', 'Save draft changes')
    : t('保存为草稿', 'Save as draft');
  $('confirmTitle').textContent = t('确认操作', 'Confirm action');
  $('campaignSearch').placeholder = t('标题或正文', 'Title or message');
  if (channelStatus) {
    $('status').textContent = t('员工身份已验证', 'Staff identity verified');
    renderChannelStatus(channelStatus);
  } else if (initializationError) {
    $('status').textContent = t('营销工作区暂不可用', 'Marketing workspace unavailable');
    $('reason').textContent = reason(initializationError);
  }
  renderCampaigns();
  updateFieldCounts();
  updatePreview();
}

function updateFieldCounts() {
  $('titleCount').textContent = `${$('title').value.length} / 100`;
  $('bodyCount').textContent = `${$('body').value.length} / 850`;
}

/* v58 编辑不丢稿：本机 session 草稿（仅营销文案，不含顾客信息），保存/取消后清除。 */
function saveLocalDraft(){
  try{sessionStorage.setItem('hpMkDraft',JSON.stringify({editingId,
    title:$('title').value,body:$('body').value,image:$('image').value,target:$('target').value}))}catch{}
}
function clearLocalDraft(){try{sessionStorage.removeItem('hpMkDraft')}catch{}}
function drawChecklist(){
  const box=$('mkChecklist');if(!box)return;
  const image=$('image').value;
  const imageOk=!image||!AVAILABLE_IMAGES.size||AVAILABLE_IMAGES.has(image);
  const items=[
    [!!($('title').value.trim()&&$('body').value.trim()),($('title').value.trim()&&$('body').value.trim())?t('已填写标题与正文','Title and message filled'):t('尚未填写标题与正文','Title and message not filled yet')],
    [imageOk,image?t('配图可用：','Image available: ')+(imageLibrary.find(x=>x.value===image)?.label||image):t('纯文字发布（无配图）','Text-only post')],
    [!!channelStatus?.ready,t('实际频道：','Actual channel: ')+(channelStatus?.channel||channelStatus?.title||t('未绑定','not bound'))+(channelStatus?.ready?t(' · 机器人可发帖',' · bot can post'):t(' · 机器人暂无发帖权限',' · bot cannot post yet'))],
    [null,t('发布权限维持现状：有 marketing 权限即可发布，保存草稿不会发送；发布需再次确认','Publishing permission unchanged: marketing permission may publish; saving a draft sends nothing; publishing needs confirmation')],
    [null,t('发送超时/结果未知时先查频道与记录，不自动重发','On timeout/unknown result, check channel and records first; never auto-resend')]
  ];
  box.innerHTML=items.map(([ok,text])=>'<li'+(ok==null?'':' data-ok="'+ok+'"')+'>'+escapeHtml(text)+'</li>').join('');
}
function updatePreview() {
  const image = $('image').value;
  $('previewImg').hidden = !image;
  $('previewImg').alt = image ? (imageLibrary.find(x => x.value === image)?.label || '') : '';
  if (image) $('previewImg').src = imageUrlOf(image);
  else $('previewImg').removeAttribute('src');
  $('previewTitle').textContent = $('title').value.trim() || 'HU PAN 湖畔';
  $('previewBody').textContent = $('body').value.trim() || 'Where the East Meets the World.';
  const target = targetLabels[$('target').value] || targetLabels.home;
  $('previewTarget').textContent = lang === 'zh' ? target[0] : target[1];
  drawChecklist();
}

function formatDate(value) {
  const date = new Date(Number(value));
  if (!Number.isFinite(date.getTime())) return t('日期未知', 'Date unavailable');
  return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Dubai'
  }).format(date);
}

function campaignStatus(status) {
  return ({
    draft: t('草稿', 'Draft'),
    published: t('已发布', 'Published'), unpublished: t('已下线（频道消息待手动删）', 'Unpublished (delete channel post manually)'),
    sending: t('发布中', 'Sending'),
    review: t('待核实', 'Review required')
  })[status] || t('状态未知', 'Status unavailable');
}

function campaignDetails(campaign) {
  const details = [];
  if (campaign.status === 'published') {
    details.push(`${t('发布时间', 'Published')}: ${formatDate(campaign.published_at || campaign.created_at)}`);
  } else {
    details.push(`${t('创建时间', 'Created')}: ${formatDate(campaign.created_at)}`);
  }
  const target = targetLabels[campaign.target] || targetLabels.home;
  details.push(`${t('跳转', 'Destination')}: ${lang === 'zh' ? target[0] : target[1]}`);
  details.push(`${t('访问', 'Visits')}: ${Number(campaign.visits) || 0}`);
  return details.map(detail => `<span>${escapeHtml(detail)}</span>`).join('');
}

function renderCampaign(campaign) {
  const id = escapeHtml(campaign.id);
  const title = escapeHtml(campaign.title);
  const body = escapeHtml(campaign.body);
  const status = escapeHtml(campaign.status);
  const staleImage = campaign.image && AVAILABLE_IMAGES.size && !AVAILABLE_IMAGES.has(campaign.image);
  const reviewNote = campaign.status === 'review'
    ? `<p class="row-notice">${t('发布结果待核实。请先在频道检查消息，不要重复发布。', 'Delivery is unconfirmed. Check the channel first and do not publish again.')}</p>`
    : campaign.status === 'sending'
      ? `<p class="row-notice">${t('发布正在处理。请刷新记录确认状态。', 'Publishing is in progress. Refresh the record to check its status.')}</p>`
      : '';
  const imageNote = staleImage
    ? `<p class="row-notice">${t('这篇草稿的旧配图不可用，请编辑后重新选择图片或改为纯文字。', 'This draft uses an unavailable image. Edit it to choose another image or text only.')}</p>`
    : '';
  let actions = '';
  if (campaign.status === 'draft') {
    actions = `<button class="tertiary" type="button" data-action="edit" data-id="${id}">${t('编辑', 'Edit')}</button>
      <button class="primary" type="button" data-action="publish" data-id="${id}"${staleImage ? ' disabled' : ''}>${staleImage ? t('需更换图片', 'Replace image first') : t('发布到频道', 'Publish to channel')}</button>
      <button class="text-button" type="button" data-action="delete" data-id="${id}">${t('删除', 'Delete')}</button>`;
  } else if (campaign.status === 'published' || campaign.status === 'unpublished') {
    const channel = String(window.marketingChannel || '').replace(/^@/, '');
    const view = channel && campaign.message_id ? `<a class="tertiary" href="https://t.me/${encodeURIComponent(channel)}/${Number(campaign.message_id)}" target="_blank" rel="noopener noreferrer">${t('查看频道消息', 'View channel post')}</a>` : '';
    actions = view + `<button class="text-button" type="button" data-action="delete" data-id="${id}">${campaign.status==='published'?t('下线并删除','Unpublish & delete'):t('删除记录','Delete record')}</button>`;
  }
  return `<article class="campaign-row status-${status}">
    <div class="campaign-content">
      <div class="campaign-title-row"><h3>${title}</h3><span class="status-badge badge-${status}">${campaignStatus(campaign.status)}</span></div>
      <p class="campaign-copy">${body}</p>
      <div class="campaign-details">${campaignDetails(campaign)}</div>
      ${reviewNote}${imageNote}
    </div>
    <div class="campaign-actions">${actions}</div>
  </article>`;
}

function renderCampaigns() {
  const totals = { draft: 0, published: 0 };
  let visits = 0;
  for (const campaign of campaigns) {
    if (campaign.status === 'draft') totals.draft += 1;
    if (campaign.status === 'published') totals.published += 1;
    visits += Number(campaign.visits) || 0;
  }
  $('draftCount').textContent = totals.draft;
  $('postCount').textContent = totals.published;
  $('visitCount').textContent = visits;

  const query = $('campaignSearch').value.trim().toLowerCase();
  const selectedStatus = $('statusFilter').value;
  const filtered = campaigns.filter(campaign => {
    const matchesStatus = selectedStatus === 'all' || campaign.status === selectedStatus;
    const content = `${campaign.title || ''} ${campaign.body || ''}`.toLowerCase();
    return matchesStatus && (!query || content.includes(query));
  });

  $('resultCount').textContent = t(`显示 ${filtered.length} / ${campaigns.length} 条`, `Showing ${filtered.length} of ${campaigns.length}`);
  $('campaigns').innerHTML = filtered.length
    ? filtered.map(renderCampaign).join('')
    : `<div class="empty-state"><span class="empty-mark" aria-hidden="true">湖</span><p>${campaigns.length
      ? t('没有符合筛选条件的记录。', 'No records match these filters.')
      : t('暂无营销记录。选择模版或新建一篇草稿。', 'No campaign records yet. Choose a template or create a draft.')}</p></div>`;
}

function renderChannelStatus(status) {
  channelStatus = status;
  window.marketingChannel = status.channel || '';
  $('channelName').textContent = (status.title || 'HU PAN · Dubai') + (status.channel ? ' · ' + status.channel : '');
  $('channelTitle').textContent = status.title || status.channel || 'HU PAN';
  drawChecklist();
  $('channelSummary').textContent = status.ready
    ? t('频道已连接，可以发布活动内容。', 'The channel is connected and ready for campaign posts.')
    : t('机器人缺少频道发帖权限，请联系负责人检查设置。', 'The bot needs channel posting permission. Ask an owner to check the settings.');
  const capabilities = [
    ['postCapability', status.ready],
    ['appCapability', status.mainApp],
    ['pinCapability', status.canPin]
  ];
  for (const [id, enabled] of capabilities) {
    $(id).classList.toggle('is-ready', Boolean(enabled));
    $(id).classList.toggle('is-missing', !enabled);
    const label = id === 'postCapability'
      ? t('发帖权限', 'Post permission')
      : id === 'appCapability'
        ? t('小程序入口', 'Mini App')
        : t('置顶权限', 'Pin permission');
    $(id).textContent = `${enabled ? '✓' : '—'} ${label}`;
  }
  const canPublishNavigation = status.ready && status.mainApp && status.canPin;
  $('navigation').disabled = !canPublishNavigation;
  $('navigationHelp').textContent = canPublishNavigation
    ? t('只在首次发布时创建导航消息，之后可重新置顶。', 'Creates the navigation post once, then re-pins the existing message.')
    : t('发布导航需同时具备发帖、置顶权限并启用主小程序。', 'Navigation requires post and pin permissions plus an enabled Main Mini App.');
}

async function refresh() {
  const data = await api('campaigns');
  campaigns = data.campaigns || [];
  renderCampaigns();
}

function resetEditor() {
  $('compose').reset();
  editingId = null;
  clearLocalDraft();
  $('cancelEdit').hidden = true;
  $('legacyImageNotice').hidden = true;
  updateLanguage();
}

function startEditing(campaign) {
  editingId = campaign.id;
  $('cancelEdit').hidden = false;
  $('title').value = campaign.title || '';
  $('body').value = campaign.body || '';
  $('target').value = campaign.target || 'home';
  $('image').value = campaign.image || ''; renderImageGrid();
  if (campaign.image && AVAILABLE_IMAGES.size && !AVAILABLE_IMAGES.has(campaign.image)) {
    $('legacyImageNotice').textContent = t(
      '这篇草稿引用的旧图片已不在当前素材中，请重新选择图片或保留纯文字。',
      'The image used by this draft is no longer in the current media library. Choose a replacement or keep it text only.'
    );
    $('legacyImageNotice').hidden = false;
  }
  $('template').value = '';
  updateLanguage();
  $('compose').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('title').focus({ preventScroll: true });
}

function askConfirm(message, confirmLabel) {
  $('confirmCopy').textContent = message;
  $('confirmAccept').textContent = confirmLabel;
  const dialog = $('confirmDialog');
  const releaseLayer=window.hpShell?.pushLayer(()=>finishConfirm(false));
  dialog.addEventListener('close',()=>releaseLayer?.(),{once:true});
  dialog.showModal();
  $('confirmAccept').focus();
  return new Promise(resolve => {
    confirmResolver = resolve;
  });
}

function finishConfirm(confirmed) {
  const resolve = confirmResolver;
  confirmResolver = null;
  if ($('confirmDialog').open) $('confirmDialog').close();
  if (resolve) resolve(confirmed);
}

async function initialize() {
  /* v81：命中共享会话缓存先同步展开工作区骨架，实时校验随后校正（见 auth-gate.js）。 */
  if (window.hpAuth?.cached) { $('authSkeleton').hidden = true; $('locked').hidden = true; $('studio').hidden = false; }
  try {
    const response = await window.hpAuth.verify();
    const staff = response.body;
    if (response.status === 401) {
      location.replace('/staff-login?next=marketing');
      return;
    }
    if (!response.ok) throw Error(staff.error || 'staff_login_required');
    if (!staff.permissions.includes('marketing')) throw Error('staff_permission_denied');

    $('opsNav').hidden = !['owner','manager'].includes(staff.staff.role);
    $('staffNav').hidden = !['owner','manager'].includes(staff.staff.role);
    $('logout').hidden = false;

    const channel = await api('status');
    renderChannelStatus(channel);
    $('status').textContent = t('员工身份已验证', 'Staff identity verified');
    $('authSkeleton').hidden = true;
    $('locked').hidden = true;
    $('studio').hidden = false;
    await Promise.all([refresh(), loadImages()]); /* v83：活动与图片并行拉取，不再串行等待 */
    try{const local=JSON.parse(sessionStorage.getItem('hpMkDraft')||'null');
      if(local&&(local.title||local.body)){
        editingId=local.editingId||null;
        $('title').value=local.title||'';$('body').value=local.body||'';
        $('image').value=local.image||'';$('target').value=local.target||'home';
        $('cancelEdit').hidden=!editingId;
        renderImageGrid();updateLanguage();
        toast(t('已恢复未保存的编辑草稿','Restored unsaved draft edits'));
      }}catch{}
  } catch (error) {
    initializationError = error.message;
    $('authSkeleton').hidden = true;
    $('studio').hidden = true;
    $('locked').hidden = false;
    $('status').textContent = t('营销工作区暂不可用', 'Marketing workspace unavailable');
    $('reason').textContent = reason(error.message);
  }
}

$('lang').addEventListener('click', () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  updateLanguage();
});

$('template').addEventListener('change', event => {
  const template = templates[event.target.value];
  if (!template) return;
  [$('title').value, $('body').value, $('image').value, $('target').value] = template; renderImageGrid();
  $('legacyImageNotice').hidden = true;
  updateFieldCounts();
  updatePreview();
});

['title', 'body'].forEach(id => {
  $(id).addEventListener('input', () => {
    updateFieldCounts();
    updatePreview();
    saveLocalDraft();
  });
});
$('target').addEventListener('change', () => { updatePreview(); saveLocalDraft(); });
$('imageSearch').addEventListener('input', renderImageGrid);
$('imageCategory').addEventListener('change', renderImageGrid);
$('imageGrid').addEventListener('click', event => {
  const del = event.target.closest('[data-del-image]');
  if (del) { deleteUploadedImage(del.dataset.delImage); return; }
  const b = event.target.closest('[data-image]'); if (!b) return;
  $('image').value = b.dataset.image;
  $('legacyImageNotice').hidden = true;
  renderImageGrid(); updatePreview(); saveLocalDraft();
});
$('imageNone').addEventListener('click', () => { $('image').value = ''; renderImageGrid(); updatePreview(); saveLocalDraft(); });
$('imageUpload').addEventListener('change', event => { uploadImage(event.target.files[0]); event.target.value = ''; });

$('compose').addEventListener('submit', async event => {
  event.preventDefault();
  if (!$('title').value.trim() || !$('body').value.trim()) {
    toast(t('标题和正文都要填写后才能保存草稿。', 'Fill in both the title and message before saving the draft.'));
    ($('title').value.trim() ? $('body') : $('title')).focus();
    drawChecklist();
    return;
  }
  const button = $('saveCampaign');
  button.disabled = true;
  const payload = Object.fromEntries(['title', 'body', 'image', 'target'].map(id => [id, $(id).value]));
  if (editingId) payload.id = editingId;
  try {
    await api('campaigns', payload);
    resetEditor();
    await refresh();
    toast(t('草稿已保存', 'Draft saved'));
  } catch (error) {
    toast(reason(error.message));
  } finally {
    button.disabled = false;
  }
});

$('cancelEdit').addEventListener('click', resetEditor);

$('campaigns').addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const campaign = campaigns.find(item => item.id === button.dataset.id);
  if (!campaign) return;
  const action = button.dataset.action;
  if (action === 'edit') {
    startEditing(campaign);
    return;
  }
  const publish = action === 'publish';
  const message = publish
    ? t(`确认发送到实际频道 ${channelStatus?.channel || channelStatus?.title || ''}？\n配图：${campaign.image ? '有（发布前已核可用性）' : '纯文字'}\n\n${campaign.title}`, `Publish to ${channelStatus?.channel || channelStatus?.title || 'the channel'}?\nImage: ${campaign.image ? 'yes (availability checked)' : 'text only'}\n\n${campaign.title}`)
    : t(`删除这篇草稿？\n\n${campaign.title}`, `Delete this draft?\n\n${campaign.title}`);
  const confirmed = await askConfirm(publish?message:t(`确定删除「${campaign.title}」？${campaign.status==='published'?'将同时删除频道消息；若机器人无删除权限，将标记下线并提示手动删除。':'此操作不可恢复。'}`, `Delete "${campaign.title}"? ${campaign.status==='published'?'The channel post will also be deleted if the bot has permission; otherwise it is marked unpublished for manual deletion.':'This cannot be undone.'}`), publish ? t('发布', 'Publish') : t('确认删除', 'Delete'));
  if (!confirmed) return;

  button.disabled = true;
  try {
    const result=await api(action, { id: campaign.id, confirm: true });
    await refresh();
    toast(publish ? t('已发布到频道', 'Published to channel') : result?.manual_delete_required ? t('已标记下线：机器人无权删除频道消息，请在 Telegram 频道手动删除该帖。','Marked unpublished: the bot cannot delete the channel post. Delete it manually in Telegram.') : result?.channel_deleted ? t('已下线，频道消息已删除','Unpublished and channel post deleted') : t('已删除', 'Deleted'));
  } catch (error) {
    /* 超时/结果未知不自动重发：先刷新记录并查频道，状态待核实时无发布按钮。 */
    toast(publish ? t('发送结果未确认：请先查频道与下方记录，不要重复发布。', 'Result unconfirmed: check the channel and records below; do not publish again.') + ' ' + reason(error.message) : reason(error.message));
    await refresh().catch(() => {});
  } finally {
    button.disabled = false;
  }
});

$('campaignSearch').addEventListener('input', renderCampaigns);
$('statusFilter').addEventListener('change', renderCampaigns);
$('refresh').addEventListener('click', () => refresh().catch(error => toast(reason(error.message))));

$('navigation').addEventListener('click', async () => {
  const confirmed = await askConfirm(
    t('发布并置顶官方导航？如频道已有导航，系统会重新置顶现有消息。', 'Publish and pin the official navigation? If it already exists, the current message will be re-pinned.'),
    t('发布导航', 'Publish navigation')
  );
  if (!confirmed) return;
  const button = $('navigation');
  button.disabled = true;
  try {
    const result = await api('navigation', { confirm: true });
    toast(result.pinned ? t('官方导航已置顶', 'Official navigation pinned') : t('请在频道检查导航状态', 'Check the navigation status in the channel'));
  } catch (error) {
    toast(reason(error.message));
  } finally {
    button.disabled = !(channelStatus?.ready && channelStatus.mainApp && channelStatus.canPin);
  }
});

$('confirmAccept').addEventListener('click', () => finishConfirm(true));
$('confirmCancel').addEventListener('click', () => finishConfirm(false));
$('confirmDialog').addEventListener('cancel', event => {
  event.preventDefault();
  finishConfirm(false);
});
$('confirmDialog').addEventListener('click', event => {
  if (event.target === $('confirmDialog')) finishConfirm(false);
});

$('logout').addEventListener('click', async () => {
  await fetch('/api/staff/logout', { method: 'POST' });
  window.hpAuth?.clear();
  location.replace('/staff-login');
});

updateFieldCounts();
updatePreview();
if (window.Telegram?.WebApp) {
  window.Telegram.WebApp.ready();
  if (typeof window.Telegram.WebApp.expand === 'function') window.Telegram.WebApp.expand();
}
initialize();

/* v47：记住上次营销目标入口与配图选择。 */
(function(){try{
 const target=$('target'),image=$('image');
 if(target&&localStorage.getItem('hpMkTarget'))target.value=localStorage.getItem('hpMkTarget');
 if(image&&localStorage.getItem('hpMkImage')!=null)image.value=localStorage.getItem('hpMkImage');
 target?.addEventListener('change',()=>localStorage.setItem('hpMkTarget',target.value));
 image?.addEventListener('change',()=>localStorage.setItem('hpMkImage',image.value));
}catch{}})();


/* v58 手机编辑/预览切换不丢稿；电脑始终左右对照。 */
(function(){
  const ws=$('mkWorkspace');if(!ws)return;
  const apply=view=>{
    document.querySelectorAll('[data-mk-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mkView===view)));
    const mobile=window.matchMedia('(max-width:680px)').matches;
    ws.querySelector('.compose-panel').hidden=mobile&&view==='preview';
    ws.querySelector('.preview-panel').hidden=mobile&&view==='edit';
    if(view==='preview')updatePreview();
  };
  document.querySelectorAll('[data-mk-view]').forEach(b=>b.onclick=()=>apply(b.dataset.mkView));
  window.addEventListener('resize',()=>apply(document.querySelector('[data-mk-view][aria-pressed=true]')?.dataset.mkView||'edit'));
  apply('edit');
})();
