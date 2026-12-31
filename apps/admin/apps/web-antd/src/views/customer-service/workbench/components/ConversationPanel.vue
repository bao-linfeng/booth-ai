<script setup lang="ts">
import type {
  AdminMessage,
  ConversationDetail,
  WorkbenchEvent,
} from '#/api/core/customer-service';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from 'vue';

import { IconifyIcon } from '@vben/icons';
import { useUserStore } from '@vben/stores';
import { formatDateTime } from '@vben/utils';

import {
  Button,
  Empty,
  Image,
  Input,
  Modal,
  Radio,
  Space,
  Tag,
  message as toast,
} from 'ant-design-vue';

import {
  claimConversationApi,
  closeConversationApi,
  CS_LOCALE_LABELS,
  customerLabel,
  eventText,
  listMessagesApi,
  markReadApi,
  postMessageApi,
  releaseConversationApi,
  schemeCardCoverUrl,
  STATUS_LABELS,
} from '#/api/core/customer-service';
import { statusLabels as projectStatusLabels } from '#/api/core/projects';
import { randomUuid } from '#/utils/random-uuid';

import {
  fetchAllAfter,
  maxSeq,
  mergeMessages,
  minSeq,
  readTarget,
  translationHint,
  translationOf,
} from '../timeline';

const props = defineProps<{
  canReply: boolean;
  detail: ConversationDetail | null;
  /** 当前会话的最新工作台事件（含递增序号，便于重复事件也能触发） */
  event: null | { event: WorkbenchEvent; version: number };
  supervise: boolean;
}>();
const emit = defineEmits<{ changed: []; contextAdded: []; transfer: [] }>();
/** 封面加载失败（方案已下架、无效果图或换主题图已不可用）的图片地址，这些卡片改显示图标 */
const brokenCovers = reactive(new Set<string>());

interface Pending {
  body: string;
  clientMessageId: string;
  conversationId: string;
  kind: 'note' | 'text';
  status: 'failed' | 'sending';
}

const userStore = useUserStore();
const messages = ref<AdminMessage[]>([]);
/** 发送队列与草稿按会话保存：切走再切回时仍能看到发送中/失败的消息并重试 */
const outbox = reactive(new Map<string, Pending[]>());
const drafts = new Map<string, Pick<Pending, 'body' | 'kind'>>();
/**
 * 消息窗口版本：每次切换会话递增。异步请求发出时记下版本，返回时版本不同就丢弃，
 * 避免旧会话（或同一会话上一轮窗口）的响应写进当前面板。
 */
let windowVersion = 0;
const hasMore = ref(false);
const loading = ref(false);
const acting = ref(false);
const body = ref('');
const mode = ref<'note' | 'text'>('text');
const expanded = ref(new Set<string>());
const scroller = ref<HTMLElement>();

const conversation = computed(() => props.detail?.conversation ?? null);
const pending = computed(() => {
  const id = conversation.value?.id;
  return (id && outbox.get(id)) || [];
});
const isMine = computed(
  () =>
    conversation.value?.status === 'active' &&
    conversation.value.agentAdminId === userStore.userInfo?.userId,
);
const canText = computed(() => props.canReply && isMine.value);
const canNote = computed(
  () =>
    props.canReply &&
    !!conversation.value &&
    conversation.value.status !== 'closed' &&
    (isMine.value || props.supervise),
);
function allowed(kind: Pending['kind']) {
  return kind === 'text' ? canText.value : canNote.value;
}
const canEnd = computed(
  () =>
    props.canReply &&
    (isMine.value ||
      (props.supervise && conversation.value?.status !== 'closed')),
);
const canCompose = computed(() => allowed(mode.value));
const loadFailed = ref(false);
// 只用已拉取的消息推进游标。发送回执和单条译文可能比尚未拉到的来信序号更大。
let cursor = 0;
let pendingSync = false;
let recalibrate = false;

async function scrollToBottom() {
  await nextTick();
  scroller.value?.scrollTo({ top: scroller.value.scrollHeight });
}

/** 只在页面可见时上报已读：后台标签页收到的消息不算读到，切回前台时再补报 */
async function reportRead() {
  if (
    document.visibilityState !== 'visible' ||
    loadFailed.value ||
    loading.value
  )
    return;
  const current = conversation.value;
  if (!current || !props.canReply || current.status !== 'active') return;
  if (!isMine.value && !props.supervise) return;
  const seq = readTarget(
    messages.value.filter((item) => item.seq <= cursor),
    current.agentReadSeq,
  );
  if (seq !== null) await markReadApi(current.id, seq).catch(() => undefined);
}

function reportReadWhenVisible() {
  if (document.visibilityState === 'visible' && !loading.value)
    void reportRead();
}
onMounted(() =>
  document.addEventListener('visibilitychange', reportReadWhenVisible),
);
onBeforeUnmount(() =>
  document.removeEventListener('visibilitychange', reportReadWhenVisible),
);

watch(
  () => conversation.value?.id,
  async (id, previousId) => {
    if (previousId) {
      drafts.set(previousId, { body: body.value, kind: mode.value });
    }
    const draft = id ? drafts.get(id) : undefined;
    body.value = draft?.body ?? '';
    mode.value =
      draft?.kind ?? (!canText.value && canNote.value ? 'note' : 'text');
    messages.value = [];
    hasMore.value = false;
    expanded.value = new Set();
    await loadWindow();
  },
  { immediate: true },
);

function mergeIncoming(items: AdminMessage[]) {
  messages.value = mergeMessages(messages.value, items);
  // 首屏消息也可能包含详情请求完成后才新增的卡片。
  const contexts = props.detail?.contexts;
  if (
    contexts &&
    items.some(
      ({ context }) => context && !contexts.some(({ id }) => id === context.id),
    )
  ) {
    emit('contextAdded');
  }
}

async function loadWindow() {
  const version = ++windowVersion;
  const id = conversation.value?.id;
  cursor = 0;
  pendingSync = false;
  recalibrate = false;
  loadFailed.value = false;
  loading.value = !!id;
  if (!id) return;
  try {
    const page = await listMessagesApi(id, { limit: 30 });
    if (version !== windowVersion) return;
    cursor = maxSeq(page.items);
    mergeIncoming(page.items);
    hasMore.value = page.hasMore;
    await scrollToBottom();
  } catch {
    if (version === windowVersion) loadFailed.value = true;
    return;
  } finally {
    if (version === windowVersion) loading.value = false;
  }
  if (version !== windowVersion) return;
  await (pendingSync ? fetchNewer(recalibrate) : reportRead());
}

async function fetchNewer(full: boolean) {
  const id = conversation.value?.id;
  if (!id) return;
  const version = windowVersion;
  const first = minSeq(messages.value);
  const after =
    full && first !== undefined ? Math.min(cursor, first - 1) : cursor;
  const items = await fetchAllAfter(
    (seq) => listMessagesApi(id, { after: seq, limit: 100 }),
    after,
  );
  if (version !== windowVersion) return;
  cursor = Math.max(cursor, maxSeq(items));
  const atBottom =
    !scroller.value ||
    scroller.value.scrollHeight -
      scroller.value.scrollTop -
      scroller.value.clientHeight <
      80;
  mergeIncoming(items);
  if (atBottom) await scrollToBottom();
  if (version === windowVersion) await reportRead();
}

// 收到事件后按 after 增量拉取；译文完成时只重取该条；ready 表示可能漏了事件，整窗校准
watch(
  () => props.event?.version,
  async () => {
    const id = conversation.value?.id;
    const event = props.event?.event;
    if (
      !id ||
      !event ||
      (event.type !== 'ready' && event.conversationId !== id)
    )
      return;
    if (loading.value || loadFailed.value) {
      pendingSync = true;
      recalibrate ||=
        event.type === 'ready' || event.type === 'message.translated';
      return;
    }
    if (event.type === 'message.translated' && event.seq) {
      const version = windowVersion;
      const page = await listMessagesApi(id, {
        after: event.seq - 1,
        limit: 1,
      });
      if (version !== windowVersion) return;
      messages.value = mergeMessages(messages.value, page.items);
      return;
    }
    await fetchNewer(event.type === 'ready');
  },
);

async function loadOlder() {
  const id = conversation.value?.id;
  const before = minSeq(messages.value);
  if (!id || before === undefined) return;
  const previousHeight = scroller.value?.scrollHeight ?? 0;
  const version = windowVersion;
  const page = await listMessagesApi(id, { before, limit: 30 });
  // 切换过会话（包括切走再切回）时窗口已重建，旧游标拉到的历史会留下断层
  if (version !== windowVersion) return;
  messages.value = mergeMessages(messages.value, page.items);
  hasMore.value = page.hasMore;
  await nextTick();
  if (scroller.value)
    scroller.value.scrollTop += scroller.value.scrollHeight - previousHeight;
}

async function deliver(item: Pending) {
  const id = item.conversationId;
  if (id !== conversation.value?.id || !allowed(item.kind)) return;
  item.status = 'sending';
  try {
    const { message } = await postMessageApi(id, {
      body: item.body,
      clientMessageId: item.clientMessageId,
      kind: item.kind,
    });
    const rest = (outbox.get(id) ?? []).filter((other) => other !== item);
    if (rest.length > 0) outbox.set(id, rest);
    else outbox.delete(id);
    // 发送期间已切到其他会话时只出队，消息由切回后的加载或事件拉取补上
    if (conversation.value?.id !== id) return;
    messages.value = mergeMessages(messages.value, [message]);
    await scrollToBottom();
  } catch {
    // 失败保留在列表中，重试时复用同一个 clientMessageId
    item.status = 'failed';
  }
}

async function send() {
  const id = conversation.value?.id;
  const text = body.value.trim();
  if (!id || !text || !canCompose.value) return;
  if (!outbox.has(id)) outbox.set(id, []);
  const queue = outbox.get(id);
  queue?.push({
    body: text,
    clientMessageId: randomUuid(),
    conversationId: id,
    kind: mode.value,
    status: 'sending',
  });
  // 取回响应式代理，后续状态变更才能触发渲染
  const item = queue?.at(-1);
  if (!item) return;
  body.value = '';
  void scrollToBottom();
  await deliver(item);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void send();
  }
}

async function act(run: () => Promise<unknown>, success: string) {
  acting.value = true;
  try {
    await run();
    toast.success(success);
  } finally {
    acting.value = false;
    // 抢接冲突等失败也刷新列表，让坐席看到最新状态
    emit('changed');
  }
}

function claim() {
  const id = conversation.value?.id;
  if (!id) return;
  return act(() => claimConversationApi(id), '已接入');
}

function release() {
  const id = conversation.value?.id;
  if (!id) return;
  return act(() => releaseConversationApi(id), '已释放回队列');
}

function close() {
  const id = conversation.value?.id;
  if (!id) return;
  Modal.confirm({
    title: '结束本次会话？',
    content: '结束后客户再次发消息会开始新一轮会话。',
    okText: '结束会话',
    onOk: () => {
      if (conversation.value?.id === id && canEnd.value)
        return act(() => closeConversationApi(id), '会话已结束');
    },
  });
}

function toggle(id: string) {
  const next = new Set(expanded.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expanded.value = next;
}
</script>

<template>
  <div
    class="flex h-full min-h-0 flex-col rounded-md border border-border bg-card"
  >
    <Empty
      v-if="!conversation"
      class="m-auto"
      description="从左侧选择一个会话"
    />
    <template v-else>
      <div
        class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2"
      >
        <div class="min-w-0">
          <div class="truncate font-medium">
            {{ customerLabel(conversation) }}
          </div>
          <div class="text-xs text-muted-foreground">
            {{ conversation.conversationNo }} ·
            {{ STATUS_LABELS[conversation.status] }} ·
            {{ CS_LOCALE_LABELS[conversation.customerLocale] }}
            <template v-if="conversation.agentName">
              · 坐席 {{ conversation.agentName }}
            </template>
          </div>
        </div>
        <Space>
          <Button
            v-if="canReply && conversation.status === 'queued'"
            :loading="acting"
            type="primary"
            @click="claim"
          >
            抢接
          </Button>
          <Button v-if="canText" :loading="acting" @click="release">
            释放
          </Button>
          <Button
            v-if="supervise && conversation.status !== 'closed'"
            :disabled="acting"
            @click="emit('transfer')"
          >
            改派
          </Button>
          <Button v-if="canEnd" :loading="acting" danger @click="close">
            结束
          </Button>
        </Space>
      </div>

      <div
        ref="scroller"
        class="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3"
        :class="{ 'opacity-60': loading }"
      >
        <Button v-if="loadFailed" type="link" @click="loadWindow">
          消息加载失败，点击重试
        </Button>
        <div v-if="hasMore" class="text-center">
          <Button size="small" type="link" @click="loadOlder">
            加载更早的消息
          </Button>
        </div>
        <template v-for="item in messages" :key="item.id">
          <div
            v-if="item.kind === 'event'"
            class="text-center text-xs text-muted-foreground"
          >
            {{ eventText(item) }} · {{ formatDateTime(item.createdAt) }}
          </div>
          <div
            v-else-if="item.kind === 'context' && item.context"
            class="mx-auto flex max-w-[90%] items-start gap-3 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2 text-sm"
          >
            <template v-if="item.context.kind === 'scheme'">
              <!-- 封面小图点击放大（换主题卡片为发送时选定的效果图）；方案下架或无图时退回图标 -->
              <Image
                v-if="!brokenCovers.has(schemeCardCoverUrl(item.context))"
                :src="schemeCardCoverUrl(item.context)"
                :alt="`${item.context.snapshot.schemeCode} ${item.context.snapshot.themeResultId ? 'AI 换主题效果图' : '效果图'}`"
                :width="80"
                :height="45"
                class="shrink-0 rounded-md border border-border object-cover"
                data-cs-scheme-cover
                @error="brokenCovers.add(schemeCardCoverUrl(item.context))"
              />
              <IconifyIcon
                v-else
                icon="lucide:box"
                class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div class="min-w-0">
                <p class="break-words text-xs text-muted-foreground">
                  方案 ·
                  <span class="font-mono">{{
                    item.context.snapshot.schemeCode
                  }}</span>
                  <template v-if="item.context.snapshot.themeResultId">
                    · <span data-cs-themed>AI 换主题效果</span>
                  </template>
                </p>
                <p
                  class="truncate font-medium"
                  :title="item.context.snapshot.name"
                >
                  {{ item.context.snapshot.name }}
                </p>
                <p class="text-xs text-muted-foreground">
                  <template
                    v-if="
                      item.context.snapshot.lengthMm &&
                      item.context.snapshot.widthMm
                    "
                  >
                    {{ item.context.snapshot.lengthMm / 1000 }} ×
                    {{ item.context.snapshot.widthMm / 1000 }} m
                  </template>
                  <template v-if="item.context.snapshot.openingCount">
                    · {{ item.context.snapshot.openingCount }} 面开口
                  </template>
                </p>
              </div>
            </template>
            <template v-else-if="item.context.kind === 'design'">
              <IconifyIcon
                icon="lucide:panels-top-left"
                class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div class="min-w-0">
                <p class="text-xs text-muted-foreground">
                  展台设计 · 咨询版本 V{{ item.context.snapshot.revision }}
                </p>
                <p
                  class="truncate font-medium"
                  :title="item.context.snapshot.name"
                >
                  {{ item.context.snapshot.name }}
                </p>
              </div>
            </template>
            <template v-else>
              <IconifyIcon
                icon="lucide:briefcase-business"
                class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div class="min-w-0">
                <p class="break-words text-xs text-muted-foreground">
                  项目 ·
                  <span class="font-mono">{{
                    item.context.snapshot.projectNo
                  }}</span>
                </p>
                <p
                  class="truncate font-medium"
                  :title="item.context.snapshot.exhibitionName"
                >
                  {{ item.context.snapshot.exhibitionName }}
                </p>
                <p class="text-xs text-muted-foreground">
                  {{ item.context.snapshot.city }} ·
                  {{
                    projectStatusLabels[item.context.snapshot.status] ??
                    item.context.snapshot.status
                  }}
                </p>
              </div>
            </template>
          </div>
          <div
            v-else
            class="flex"
            :class="
              item.senderType === 'agent' ? 'justify-end' : 'justify-start'
            "
          >
            <div
              class="max-w-[75%] rounded-lg px-3 py-2"
              :class="
                item.kind === 'note'
                  ? 'border border-yellow-300 bg-yellow-50 text-yellow-900'
                  : item.senderType === 'agent'
                    ? 'bg-primary/10'
                    : 'bg-accent'
              "
            >
              <div class="mb-1 text-xs text-muted-foreground">
                <Tag v-if="item.kind === 'note'" class="m-0" color="gold">
                  内部备注
                </Tag>
                <Tag v-if="item.kind === 'offline'" class="m-0" color="purple">
                  留言
                </Tag>
                {{
                  item.senderName ??
                  (item.senderType === 'customer' ? '客户' : '客服')
                }}
                · {{ formatDateTime(item.createdAt) }}
              </div>
              <div class="whitespace-pre-wrap break-words">{{ item.body }}</div>
              <template v-if="translationOf(item)">
                <div
                  v-if="item.senderType === 'customer' || expanded.has(item.id)"
                  class="mt-1 whitespace-pre-wrap break-words border-t border-border pt-1 text-sm text-muted-foreground"
                >
                  {{
                    translationOf(item)!.body ??
                    translationHint(translationOf(item))
                  }}
                  <span
                    v-if="translationOf(item)!.status === 'failed'"
                    class="text-red-500"
                    >（翻译失败）</span>
                </div>
                <Button
                  v-if="item.senderType === 'agent'"
                  class="h-auto p-0 text-xs"
                  size="small"
                  type="link"
                  @click="toggle(item.id)"
                >
                  {{
                    expanded.has(item.id)
                      ? '收起译文'
                      : `查看${CS_LOCALE_LABELS[translationOf(item)!.locale]}译文`
                  }}
                </Button>
              </template>
            </div>
          </div>
        </template>
        <div
          v-for="item in pending"
          :key="item.clientMessageId"
          class="flex justify-end"
        >
          <div class="max-w-[75%] rounded-lg bg-primary/5 px-3 py-2 opacity-70">
            <div class="whitespace-pre-wrap break-words">{{ item.body }}</div>
            <div class="mt-1 text-xs">
              <Tag v-if="item.kind === 'note'" color="gold">内部备注</Tag>
              <span v-if="item.status === 'sending'">发送中…</span>
              <span v-else class="text-red-500">
                发送失败
                <Button
                  class="h-auto p-0 text-xs"
                  size="small"
                  type="link"
                  :disabled="!allowed(item.kind)"
                  @click="deliver(item)"
                  >重试</Button>
              </span>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="body && !canCompose"
        class="px-4 py-2 text-sm text-muted-foreground"
      >
        当前无权发送{{
          mode === 'note' ? '内部备注' : '公开回复'
        }}，草稿已保留。
      </div>
      <div
        v-if="canText || canNote"
        class="flex flex-col gap-2 border-t border-border px-4 py-2"
      >
        <Radio.Group
          v-model:value="mode"
          class="self-start"
          size="small"
          button-style="solid"
        >
          <Radio.Button :disabled="!canText" value="text">
            回复客户
          </Radio.Button>
          <Radio.Button :disabled="!canNote" value="note">
            内部备注
          </Radio.Button>
        </Radio.Group>
        <Input.TextArea
          v-model:value="body"
          :auto-size="{ minRows: 2, maxRows: 6 }"
          :maxlength="2000"
          :placeholder="
            mode === 'text'
              ? '输入回复，Enter 发送，Shift+Enter 换行；发送后自动翻译成客户语言'
              : '内部备注仅坐席可见'
          "
          show-count
          @keydown="onKeydown"
        />
        <div class="text-right">
          <Button
            :disabled="!body.trim() || !canCompose"
            type="primary"
            @click="send"
          >
            发送
          </Button>
        </div>
      </div>
    </template>
  </div>
</template>
