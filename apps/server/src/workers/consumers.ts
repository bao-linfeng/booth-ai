import type { Queue, Worker } from 'bullmq';

interface QueueConsumer {
  worker: Pick<Worker, 'isRunning' | 'isPaused' | 'close'>;
  queue: Pick<Queue, 'close'>;
}

// Health and shutdown must cover the same consumers, including each worker's blocking Redis connection.
export function createConsumerGroup(consumers: Record<string, QueueConsumer>) {
  const entries = Object.entries(consumers);
  return {
    health: () => Object.fromEntries(entries.map(([name, { worker }]) => [name, worker.isRunning() && !worker.isPaused()])),
    async close(lanes: Promise<void>) {
      // Stop accepting jobs immediately. Producers remain available to in-flight jobs and dispatchers.
      await Promise.all([lanes, ...entries.map(([, { worker }]) => worker.close())]);
      await Promise.all(entries.map(([, { queue }]) => queue.close()));
    },
  };
}
