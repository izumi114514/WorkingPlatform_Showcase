"""从仓库根目录运行 python -B tests/browser_smoke.py。使用临时浏览器和模拟的本地数据服务。"""
import html
import os
import re
import shutil
import subprocess
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEST = """
<script>
window.errors = [];
window.addEventListener('error', e => errors.push(e.message));
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
let remote = [], remoteCols = {}, revision = 1, clash = null;
window.fetch = async function (url, options) {
  const json = obj => Response.json({ok: true, ...obj});
  if (url === '/api/state') return json({initialized: true, revision, tasks: [],
    collections: {workbench_error_test_injected_v1: {version: 1, value: '1'}}});
  if (url.startsWith('/api/state/changes')) {
    const collections = remoteCols;
    remoteCols = {};
    return json({revision, tasks: remote.splice(0), collections});
  }
  if (url === '/api/state/commit') {
    const body = JSON.parse(options.body);
    if (clash) {
      const conflicts = [clash(body)];
      clash = null;
      return Response.json({conflicts}, {status: 409});
    }
    revision++;
    return json({versions: {
      tasks: Object.fromEntries(body.tasks.map(t => [t.id, t.baseVersion + 1])),
      collections: Object.fromEntries(body.collections.map(c => [c.key, c.baseVersion + 1])),
    }});
  }
  return json({jobs: [], accounts: [], files: [], items: []});
};
window.addEventListener('DOMContentLoaded', async () => {
  const check = (condition, name) => { if (!condition) throw Error(name); };
  const until = async (ready, name) => {
    for (let i = 0; i < 100 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    check(ready(), name);
  };
  try {
    const {stateSync: sync, store, ui, uiParts: u} = Workbench;
    await sync.init();
    store.load();
    ui.init();
    u.openCreateTaskModal();
    u.closeCreateTaskModal();
    u.openGroupEditor();
    u.els.groupEditorCancelBtn.click();
    const task = store.createTask({title:'A', note:'old', schedule:{type:'once',runAt:Date.now()+3600000}});
    ui.renderAll();
    await sync.ensureSaved();
    ui.openTaskModal(task.id);
    const els = u.els;
    remote = [{version: 2, data:{...task,title:'B', schedule:null}}];
    revision++;
    await sync.pullLatest();
    check(store.getTaskById(task.id).title === 'B', '同步标题');
    els.modalNoteInput.value = 'draft';
    els.modalNoteInput.dispatchEvent(new Event('input', {bubbles:true}));
    els.modalEditForm.dispatchEvent(new Event('submit', {cancelable:true}));
    await until(() => els.taskModalBackdrop.hidden, '编辑未关闭');
    const saved = store.getTaskById(task.id);
    check(saved.title === 'B' && saved.schedule === null && saved.note === 'draft', '编辑内容被覆盖');
    ui.openTaskModal(task.id);
    els.modalTitleInput.value = 'C';
    remote = [{version: 4, data:{...saved,title:'D'}}];
    revision++;
    els.modalEditForm.dispatchEvent(new Event('submit', {cancelable:true}));
    const pick = async (value) => {
      await until(() => els.editConflictDialog.open, '没有弹出选择窗口');
      check(els.editConflictSaveBtn.disabled, '没选就能保存');
      els.editConflictList.querySelector('input[value=' + value + ']').click();
      els.editConflictSaveBtn.click();
    };
    await until(() => els.editConflictDialog.open, '没有弹出选择窗口');
    check(!els.taskModalBackdrop.hidden && els.modalTitleInput.value === 'C', '冲突草稿丢失');
    check(store.getTaskById(task.id).title === 'D', '没选就覆盖了先保存的标题');
    check(els.editConflictList.textContent.includes('用我的C') && els.editConflictList.textContent.includes('用最新的D'), '选择内容不对');
    await pick('mine');
    await until(() => els.taskModalBackdrop.hidden && store.getTaskById(task.id).title === 'C', '选用我的没有保存');

    const group = store.createTaskGroup({title:'组', items:[{title:'一步',groupRefMode:'none'},{title:'二步'}]});
    ui.renderAll();
    await sync.ensureSaved();
    ui.openTaskModal(group.id);
    els.modalGroupTitleInput.value = '组名';
    els.modalGroupTitleSaveBtn.click();
    await until(() => store.getTaskById(group.id).title === '组名', '组名没保存');
    u.openGroupItemEditor(store.getTaskById(group.id), 1);
    els.newTaskNote.value = '从详情改';
    els.createTaskForm.dispatchEvent(new Event('submit', {cancelable:true}));
    await until(() => store.getTaskById(group.id).groupItems[1].note === '从详情改', '详情里的步骤没保存');
    check(!els.taskModalBackdrop.hidden && els.createTaskModalBackdrop.hidden, '改完步骤没回到详情');
    u.closeTaskModal();

    // 编辑器里开着第一步的窗口，别处改了第一步的优先级和第二步
    u.openGroupEditor(store.getTaskById(group.id));
    els.groupItemsList.querySelectorAll('.group-item-row')[0].querySelector('button').click();
    els.newTaskNote.value = '我写的';
    const far = store.getTaskById(group.id);
    far.groupItems[0].priority = 'urgent';
    far.groupItems[1].note = '别处写的';
    remote = [{version: 99, data: far}];
    revision++;
    await sync.pullLatest();
    check(els.newTaskNote.value === '我写的' && u.state.createPriority === 'urgent', '步骤窗口没有跟着更新');
    els.createTaskForm.dispatchEvent(new Event('submit', {cancelable:true}));
    await until(() => !els.groupEditorBackdrop.hidden, '没回到任务组编辑器');
    els.groupEditorSaveBtn.click();
    await until(() => els.groupEditorBackdrop.hidden, '任务组编辑器没关闭');
    const items = store.getTaskById(group.id).groupItems;
    check(items[0].note === '我写的' && items[0].priority === 'urgent' && items[1].note === '别处写的', '任务组没有合并');

    // 员工档案：别处改了权限，窗口里只改简介
    const member = store.createMember({name:'小李', type:'ai', permissionLevel:'ask_important'});
    await sync.ensureSaved();
    ui.openMemberModal(member.id);
    els.memberBioInput.value = '新简介';
    remoteCols = {workbench_members_v1: {version: 99, value: JSON.stringify(store.getMembers().map(m =>
      m.id === member.id ? {...m, permissionLevel: 'ask_all'} : m))}};
    revision++;
    await sync.pullLatest();
    check(els.memberPermissionPicker.querySelector('.active').dataset.permission === 'ask_all', '权限没有更新到窗口');
    els.memberForm.dispatchEvent(new Event('submit', {cancelable:true}));
    await until(() => els.memberModalBackdrop.hidden, '员工档案没关闭');
    const savedMember = store.getMemberById(member.id);
    check(savedMember.permissionLevel === 'ask_all' && savedMember.bio === '新简介', '员工档案没有合并');

    // 提交那一刻别处刚好也保存了简介：不提示「没有保存」，直接让用户选
    ui.openMemberModal(member.id);
    els.memberBioInput.value = '我的简介';
    els.memberNameInput.value = '小王';
    clash = body => ({kind: 'collection', key: 'workbench_members_v1', version: 200,
      value: JSON.stringify(JSON.parse(body.collections.find(c => c.key === 'workbench_members_v1').value).map(m =>
        m.id === member.id ? {...m, name: '小李', bio: '抢先保存'} : m))});
    els.memberForm.dispatchEvent(new Event('submit', {cancelable:true}));
    await until(() => els.editConflictDialog.open, '撞上之后没有弹出选择窗口');
    check(els.editConflictList.textContent.includes('抢先保存'), '提交时撞上的修改没有让用户选');
    await pick('latest');
    await until(() => els.memberModalBackdrop.hidden && store.getMemberById(member.id).bio === '抢先保存' && store.getMemberById(member.id).name === '小王', '撞上之后没有合并');

    // 模板和模型配置能打开并保存
    const tpl = store.createTaskTemplate({name:'模板', title:'标题'});
    u.openTemplateManager();
    Array.from(document.querySelectorAll('#templateManagerBackdrop button')).find(b => b.textContent.includes('编辑')).click();
    els.newTaskNote.value = '模板正文';
    els.createTaskForm.dispatchEvent(new Event('submit', {cancelable:true}));
    await until(() => store.getTaskTemplateById(tpl.id).note === '模板正文', '模板没保存');
    els.templateManagerCloseBtn.click();
    u.openGeminiModal('deepseek');
    els.geminiApiKeyInput.value = 'test-key';
    els.geminiForm.dispatchEvent(new Event('submit', {cancelable:true}));
    await until(() => store.getProviderConfig('deepseek').apiKey === 'test-key' && els.geminiForm.hidden, '模型配置没保存');
    els.geminiModalCloseBtn.click();
    u.openCreateTaskModal();
    els.newTaskTitle.value = '每周简报';
    els.createScheduleRecurCheck.click();
    document.getElementById('createCycleStart').value = '12';
    els.createScheduleFreq.value = 'weekly';
    els.createTaskForm.dispatchEvent(new Event('submit', {cancelable:true}));
    await until(() => store.getTaskTemplates().some(t => t.title === '每周简报'), '没有存入周期模板');
    const plan = store.getTaskTemplates().find(t => t.title === '每周简报');
    check(plan.autoRunEnabled && plan.lastCycleIndex === 11 && !store.getCycleHistory(plan.id).length,
      '新建周期计划提前生成了任务或未记录起始期号');
    await sync.ensureSaved();
    u.openTemplateManager();
    els.templateManagerKinds.querySelector('[data-template-kind=cycle]').click();
    const action = label => Array.from(els.templateManagerList.querySelectorAll('button')).find(b => b.textContent === label);
    action('暂停').click();
    await sync.ensureSaved();
    check(!store.getTaskTemplateById(plan.id).autoRunEnabled, '暂停未生效');
    action('开启').click();
    await sync.ensureSaved();
    action('立即执行').click();
    await sync.ensureSaved();
    const [occurrence] = store.prepareCycles({now:Date.now()});
    check(occurrence && store.getTaskById(occurrence.taskId).cycleIndex === 12, '立即执行未生成指定期号');
    els.templateManagerCloseBtn.click();
    ui.renderAll();
    document.querySelector('button.schedule-tag.is-cycle').click();
    check(!els.templateManagerBackdrop.hidden && action('收起记录'), '看板期号没有打开对应模板');
    action('收起记录').click();
    action('往期记录').click();
    els.templateManagerList.querySelector('.cycle-history button').click();
    check(!els.taskModalBackdrop.hidden && els.modalInfoFields.textContent.includes('第 12 期'), '往期记录不能查看任务');
    u.closeTaskModal();
    await sync.ensureSaved();
    const memo = document.getElementById('memoTextarea');
    const meta = document.getElementById('memoEditorMeta');
    const editMemo = text => {
      memo.value = text;
      memo.dispatchEvent(new Event('input'));
      memo.dispatchEvent(new Event('blur'));
    };
    document.getElementById('memoCreateBtn').click();
    editMemo('第一版');
    check(meta.textContent.startsWith('保存中'), '备忘录回执前误报成功');
    await sync.ensureSaved();
    check(meta.textContent.startsWith('已保存') && meta.textContent.endsWith('3 字'), '备忘录确认后未更新');
    clash = body => {
      const row = body.collections.find(c => c.key === 'workbench_memos_v1');
      return {kind: 'collection', key: row.key, version: row.baseVersion + 1,
        value: JSON.stringify([{...JSON.parse(row.value)[0], content:'另一页'}])};
    };
    editMemo('本页草稿');
    await sync.ensureSaved();
    ui.renderAll();
    check(store.getMemos()[0].content === '另一页', '覆盖了先保存的正文');
    check(meta.textContent.startsWith('未保存') && memo.value === '本页草稿', '冲突误报成功或草稿丢失');
    memo.value = '继续输入';
    memo.dispatchEvent(new Event('input'));
    remoteCols = {workbench_memos_v1: {version: 999,
      value: JSON.stringify([{...store.getMemos()[0], content:'其他窗口又改了'}])}};
    revision++;
    await sync.pullLatest();
    memo.dispatchEvent(new Event('blur'));
    check(meta.textContent.startsWith('未保存') && memo.value === '继续输入' &&
      store.getMemos()[0].content === '其他窗口又改了', '停笔前收到新版本时覆盖了先保存的正文');
    ui.openMemberModal(store.getMembers()[0].id);
    check(!errors.length, errors.join(' | '));
    document.title = 'SMOKE PASS';
  } catch (e) {
    document.title = 'SMOKE FAILED ' + e.stack + ' ' + errors.join(' | ');
  }
});
</script>
"""


class StaticSite(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    browser = os.environ.get('WORKBENCH_BROWSER', r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe')
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        site = Path(folder) / 'site'
        shutil.copytree(ROOT / 'src', site / 'src')
        page = (ROOT / 'index.html').read_text(encoding='utf-8')
        page = re.sub(r'  <script defer src="src/js/app.js[^<]+</script>', '', page)
        (site / 'index.html').write_text(page.replace('</head>', TEST + '</head>'), encoding='utf-8')
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(StaticSite, directory=str(site))) as http:
            threading.Thread(target=http.serve_forever, daemon=True).start()
            try:
                result = subprocess.run([browser, '--headless', '--disable-gpu', '--no-first-run',
                                         '--disable-background-networking', '--disable-extensions',
                                         '--user-data-dir=' + str(Path(folder) / 'profile'), '--dump-dom',
                                         '--virtual-time-budget=10000', f'http://127.0.0.1:{http.server_port}/'],
                                        capture_output=True, timeout=45)
                title = re.search(r'<title>(.*?)</title>', result.stdout.decode('utf-8', 'replace'), re.S)
                message = html.unescape(title[1]) if title else result.stderr.decode('utf-8', 'replace')[-800:]
                print(message)
                if message != 'SMOKE PASS':
                    raise SystemExit(1)
            finally:
                http.shutdown()


if __name__ == '__main__':
    main()
