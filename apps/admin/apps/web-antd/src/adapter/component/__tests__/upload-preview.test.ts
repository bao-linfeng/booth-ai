import { createApp, defineComponent, h, nextTick } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { initComponentAdapter } from '#/adapter/component';
import { initSetupVbenForm, useVbenForm } from '#/adapter/form';

vi.mock('@vben/locales', () => ({
  $t: (key: string) => key,
}));

async function waitForFileInput(container: HTMLElement) {
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 50));
    await nextTick();
    const input = container.querySelector('input[type="file"]');
    if (input) return input as HTMLInputElement;
  }
  return null;
}

function mountUploadForm(modelPropName?: 'fileList' | 'modelValue') {
  let capturedFormApi: any;
  const Wrapper = defineComponent({
    setup() {
      const [Form, formApi] = useVbenForm({
        schema: [
          {
            component: 'Upload',
            componentProps: {
              accept: '.webp,.png,.jpg,.jpeg,image/webp,image/png,image/jpeg',
              beforeUpload: () => false,
              listType: 'picture-card',
              maxCount: 1,
            },
            fieldName: 'thumbnailFileList',
            label: '缩略图',
            ...(modelPropName ? { modelPropName } : {}),
          },
        ],
        showDefaultActions: false,
      });
      capturedFormApi = formApi;
      return () => h(Form);
    },
  });

  const container = document.createElement('div');
  document.body.append(container);
  const app = createApp(Wrapper);
  app.mount(container);

  return {
    cleanup: () => {
      app.unmount();
      container.remove();
    },
    container,
    formApi: capturedFormApi,
  };
}

describe('withPreviewUpload picture-card thumbnail preview', () => {
  const origCreateObjectURL = URL.createObjectURL;
  const origImage = globalThis.Image;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    class MockImage {
      crossOrigin = '';
      height = 100;
      onload: (() => void) | null = null;
      width = 100;
      get src() {
        return this.currentSrc;
      }
      set src(v: string) {
        this.currentSrc = v;
        setTimeout(() => {
          this.onload?.();
        }, 5);
      }
      private currentSrc = '';
    }
    (globalThis as any).Image = MockImage;
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => ({ drawImage: vi.fn() }) as any,
    );
    HTMLCanvasElement.prototype.toDataURL = vi.fn(
      () => 'data:image/png;base64,MOCK',
    );
  });

  afterEach(() => {
    URL.createObjectURL = origCreateObjectURL;
    (globalThis as any).Image = origImage;
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLCanvasElement.prototype.toDataURL = origToDataURL;
  });

  it('renders img thumbnail for local file with modelValue binding', async () => {
    await initComponentAdapter();
    await initSetupVbenForm();
    await import('ant-design-vue/es/upload');

    const { cleanup, container, formApi } = mountUploadForm('modelValue');

    const input = await waitForFileInput(container);
    expect(input).not.toBeNull();
    if (!input) return;

    const file = new File(['dummy'], 'TW36_BK.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [file],
    });
    input.dispatchEvent(new Event('change'));

    await new Promise((r) => setTimeout(r, 150));
    await nextTick();

    const values = await formApi.getValues();
    expect(values.thumbnailFileList).toHaveLength(1);
    expect(values.thumbnailFileList[0].thumbUrl).toBe(
      'data:image/png;base64,MOCK',
    );

    const img = container.querySelector('img.ant-upload-list-item-image');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('data:image/png;base64,MOCK');

    cleanup();
  }, 20_000);

  it('renders img thumbnail with default fileList binding and setValues', async () => {
    await initComponentAdapter();
    await initSetupVbenForm();
    await import('ant-design-vue/es/upload');

    const { cleanup, container, formApi } = mountUploadForm();

    const input = await waitForFileInput(container);
    expect(input).not.toBeNull();
    if (!input) return;

    const file = new File(['dummy'], 'sample.webp', { type: 'image/webp' });
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [file],
    });
    input.dispatchEvent(new Event('change'));

    await new Promise((r) => setTimeout(r, 150));
    await nextTick();

    const img = container.querySelector('img.ant-upload-list-item-image');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('data:image/png;base64,MOCK');

    await formApi.setValues({
      thumbnailFileList: [
        {
          name: 'remote.webp',
          status: 'done',
          uid: 'existing',
          url: 'https://example.com/remote.webp',
        },
      ],
    });
    await new Promise((r) => setTimeout(r, 50));
    await nextTick();

    const remoteImgs = [
      ...container.querySelectorAll('img.ant-upload-list-item-image'),
    ].map((el) => el.getAttribute('src'));
    expect(remoteImgs).toContain('https://example.com/remote.webp');

    cleanup();
  }, 20_000);
});
