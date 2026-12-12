import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { activeBatch, switchScreen } from './desk-layout.mjs';

export async function expectErrorNotification(page, message) {
  await Promise.all([
    page.locator('.toast.error').filter({hasText:message}).waitFor(),
    page.locator('[role="status"][aria-live="assertive"]').filter({hasText:message}).waitFor({state:'attached'}),
  ]);
}

export async function verifyNotifications({browser,root}) {
  const pdf=await PDFDocument.create();
  pdf.addPage([300,400]);
  const upload={name:'通知测试.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())};
  for (const [width,height] of [[1332,828],[320,828],[390,440]]) {
    const mobile=width<=780;
    const page=await browser.newPage({viewport:{width,height},hasTouch:mobile,reducedMotion:'reduce'});
    const button=name=>page.getByRole('button',{name,exact:true});
    const close=button('关闭提示');
    const notice=page.locator('.toast').filter({has:close});
    async function showSuccess() {
      await page.locator('input[type=file]').setInputFiles(upload);
      const message='作业已导入。';
      await Promise.all([
        notice.getByText(message,{exact:true}).waitFor(),
        page.locator('[role="status"][aria-live="polite"]').filter({hasText:message}).waitFor({state:'attached'}),
      ]);
    }
    try {
      await page.clock.install();
      await page.goto(root); await page.locator(".start-example").click();
      await activeBatch(page,'试批样卷');
      await showSuccess();
      const style=await notice.evaluate(el=>{
        const b=el.getBoundingClientRect(), css=getComputedStyle(el);
        return {top:b.top,right:innerWidth-b.right,left:b.left,blur:css.backdropFilter,background:css.backgroundColor};
      });
      assert.ok(style.left>=0 && style.top>=0 && style.right>=0 && style.right<=24);
      if (mobile) {
        const header=await page.locator('.stage-head').boundingBox();
        assert.ok(style.top>=header.y+header.height && style.top<=header.y+header.height+24,
          'Keep the page navigation and tool toggle clear above the notice');
      } else assert.ok(style.top<=24);
      assert.match(style.blur,/blur\([1-9]/);
      assert.match(style.background,/^rgba\(.*?, 0\.\d+\)$/,'The background should let the blurred paper show through');
      await page.clock.fastForward(3900);
      assert.ok(await notice.isVisible(),'The success notice must remain readable before its timeout');
      await page.clock.fastForward(1300);
      await notice.waitFor({state:'hidden',timeout:1000});

      await showSuccess();
      if (mobile) {
        await button('批注工具').click();
        const [toolbar,toast]=await Promise.all([page.locator('#paper-tools').boundingBox(),notice.boundingBox()]);
        assert.ok(toast.y+toast.height<=toolbar.y || toast.y>=toolbar.y+toolbar.height,'The notification must clear the expanded annotation toolbar');
        await button('顺时针旋转 90 度').click({trial:true});
      }
      await notice.hover();
      await page.clock.fastForward(6000);
      assert.ok(await notice.isVisible(),'Pointer hover pauses dismissal');
      await close.focus();
      await page.mouse.move(1,1);
      await page.clock.fastForward(6000);
      assert.ok(await notice.isVisible(),'Keyboard focus keeps the notice open when the pointer leaves');
      await close.evaluate(el=>el.blur());
      await page.clock.fastForward(5200);
      await notice.waitFor({state:'hidden',timeout:1000});

      // An error raised by an open dialog must remain above its backdrop and be dismissible there.
      if (mobile) await switchScreen(page,'我的作业');
      await button('导入作业').click();
      const dialog=page.getByRole('dialog',{name:'导入作业'});
      const showError=async () => {
        await page.locator('input[type=file]').setInputFiles({
          name:'invalid.pdf',mimeType:'application/pdf',buffer:Buffer.from('invalid')
        });
        await expectErrorNotification(page,'这不是有效的 PDF 文件。');
      };
      await showError();
      if (mobile) {
        await dialog.locator('.modal-inner').evaluate(el=>{el.scrollTop=0;});
        const [error,header]=await Promise.all([notice.boundingBox(),dialog.locator('.modal-inner > header').boundingBox()]);
        assert.ok(error.y>=0 && error.y+error.height<=height);
        assert.ok(error.y+error.height<=header.y || error.y>=header.y+header.height,
          'The notice must clear the entire dialog heading and its close button');
        await dialog.getByRole('button',{name:'关闭',exact:true}).click({trial:true});
      }
      await close.click();
      assert.ok(await dialog.isVisible());
      await showError();
      await page.clock.fastForward(7150);
      assert.ok(await notice.isVisible(),'Errors have a longer reading interval than normal notices');
      await showError();
      await page.clock.fastForward(7150);
      assert.ok(await notice.isVisible(),'The repeated error starts a fresh dismissal interval');
      await page.clock.fastForward(2100);
      await notice.waitFor({state:'hidden',timeout:1000});
    } finally { await page.close(); }
  }
}
