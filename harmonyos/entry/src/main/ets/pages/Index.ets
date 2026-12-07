// Codexus Pixel for HarmonyOS. Hosts the editor in ArkWeb and serves it from the app package.
import { webview } from '@kit.ArkWeb';
import { picker, fileIo as fs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { promptAction } from '@kit.ArkUI';
import { common } from '@kit.AbilityKit';

const HOST = 'https://pixel.codexus.local/';

const MIME: Record<string, string> = {
  'html': 'text/html',
  'js': 'text/javascript',
  'css': 'text/css',
  'png': 'image/png',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'svg': 'image/svg+xml',
  'json': 'application/json',
  'webmanifest': 'application/manifest+json',
  'wasm': 'application/wasm',
  'mjs': 'text/javascript',
  'onnx': 'application/octet-stream'
};

class NativeBridge {
  private ctx: common.UIAbilityContext;

  constructor(ctx: common.UIAbilityContext) {
    this.ctx = ctx;
  }

  // Called from the editor: window.codexusHarmony.saveFile(name, base64)
  saveFile(name: string, base64: string): void {
    const options = new picker.DocumentSaveOptions();
    options.newFileNames = [name];
    const vp = new picker.DocumentViewPicker(this.ctx);
    vp.save(options).then((uris: Array<string>) => {
      if (!uris || uris.length === 0) {
        return;
      }
      const bytes = new util.Base64Helper().decodeSync(base64);
      const file = fs.openSync(uris[0], fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
      fs.writeSync(file.fd, bytes.buffer);
      fs.closeSync(file);
      promptAction.showToast({ message: 'Saved' });
    }).catch(() => {
      promptAction.showToast({ message: 'Could not save the file' });
    });
  }
}

@Entry
@Component
struct Index {
  controller: webview.WebviewController = new webview.WebviewController();
  private ctx: common.UIAbilityContext = getContext(this) as common.UIAbilityContext;
  private bridge: NativeBridge = new NativeBridge(this.ctx);

  aboutToAppear(): void {
    webview.WebviewController.setWebDebuggingAccess(false);
  }

  build() {
    Column() {
      Web({ src: HOST + 'index.html', controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(false)
        .zoomAccess(false)
        .backgroundColor('#0F1424')
        .width('100%')
        .height('100%')
        .javaScriptProxy({
          object: this.bridge,
          name: 'codexusHarmony',
          methodList: ['saveFile'],
          controller: this.controller
        })
        .onInterceptRequest((event) => {
          if (!event) {
            return null;
          }
          const url = event.request.getRequestUrl();
          if (!url.startsWith(HOST)) {
            return null;
          }
          let path = url.substring(HOST.length).split('?')[0].split('#')[0];
          if (path === '') {
            path = 'index.html';
          }
          const ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
          const response = new WebResourceResponse();
          try {
            const data = this.ctx.resourceManager.getRawFileContentSync('web/' + path);
            response.setResponseData(data.buffer as ArrayBuffer);
            response.setResponseMimeType(MIME[ext] ?? 'application/octet-stream');
            response.setResponseEncoding('utf-8');
            response.setResponseCode(200);
            response.setReasonMessage('OK');
            response.setResponseHeader([{ headerKey: 'Access-Control-Allow-Origin', headerValue: '*' }]);
          } catch (e) {
            response.setResponseData('');
            response.setResponseCode(404);
            response.setReasonMessage('Not Found');
          }
          response.setResponseIsReady(true);
          return response;
        })
        .onShowFileSelector((event) => {
          if (!event) {
            return false;
          }
          const options = new picker.PhotoSelectOptions();
          options.MIMEType = picker.PhotoViewMIMETypes.IMAGE_TYPE;
          options.maxSelectNumber = 1;
          new picker.PhotoViewPicker().select(options).then((res: picker.PhotoSelectResult) => {
            event.result.handleFileList(res.photoUris);
          }).catch(() => {
            event.result.handleFileList([]);
          });
          return true;
        })
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#0F1424')
  }
}
