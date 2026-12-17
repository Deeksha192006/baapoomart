/**
 * Reliable asynchronous background task queue with bounded concurrency,
 * deduplication, exponential-backoff retries, failure history, and clean drain.
 * Keeps email delivery, invoice generation, commission rewards, and heavy
 * exports/cleanups off the synchronous HTTP request path.
 */
const MAX_CONCURRENCY = Math.max(1, Number(process.env.TASK_QUEUE_CONCURRENCY) || 4);
const MAX_FAILURE_HISTORY = 50;

class BackgroundTaskQueue {
  constructor() {
    this.queue = [];
    this.activeCount = 0;
    this.inflightKeys = new Set();
    this.isDraining = false;
    this.drainWaiters = [];
    this.stats = {
      enqueued: 0,
      completed: 0,
      failed: 0,
      retried: 0,
      deduplicated: 0,
    };
    this.recentFailures = [];
  }

  /**
   * Enqueues a background job without blocking the caller.
   * Returns `{ queued: boolean, reason?: string }`.
   */
  enqueue(name, handler, { dedupeKey = null, maxAttempts = 3, backoffMs = 500 } = {}) {
    if (typeof handler !== 'function') {
      return { queued: false, reason: 'invalid_handler' };
    }
    if (this.isDraining) {
      return { queued: false, reason: 'draining' };
    }
    if (dedupeKey && this.inflightKeys.has(dedupeKey)) {
      this.stats.deduplicated += 1;
      return { queued: false, reason: 'duplicate' };
    }

    if (dedupeKey) {
      this.inflightKeys.add(dedupeKey);
    }

    this.stats.enqueued += 1;
    this.queue.push({
      id: `${name}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name,
      handler,
      dedupeKey,
      attempt: 0,
      maxAttempts: Math.max(1, Number(maxAttempts) || 1),
      backoffMs: Math.max(100, Number(backoffMs) || 500),
      enqueuedAt: Date.now(),
    });

    queueMicrotask(() => this._pump());
    return { queued: true };
  }

  _pump() {
    while (this.activeCount < MAX_CONCURRENCY && this.queue.length > 0) {
      const job = this.queue.shift();
      this.activeCount += 1;
      this._execute(job);
    }
    if (this.activeCount === 0 && this.queue.length === 0 && this.drainWaiters.length > 0) {
      const waiters = this.drainWaiters.splice(0);
      waiters.forEach((resolve) => resolve());
    }
  }

  async _execute(job) {
    job.attempt += 1;
    try {
      await job.handler();
      this.stats.completed += 1;
      if (job.dedupeKey) {
        this.inflightKeys.delete(job.dedupeKey);
      }
    } catch (err) {
      const message = err?.message || String(err);
      if (job.attempt < job.maxAttempts && !this.isDraining) {
        this.stats.retried += 1;
        const delay = job.backoffMs * Math.pow(2, job.attempt - 1);
        const timer = setTimeout(() => {
          this.queue.push(job);
          this._pump();
        }, delay);
        if (typeof timer.unref === 'function') timer.unref();
      } else {
        this.stats.failed += 1;
        if (job.dedupeKey) {
          this.inflightKeys.delete(job.dedupeKey);
        }
        this.recentFailures.unshift({
          id: job.id,
          name: job.name,
          attempts: job.attempt,
          error: message,
          failedAt: new Date().toISOString(),
        });
        if (this.recentFailures.length > MAX_FAILURE_HISTORY) {
          this.recentFailures.length = MAX_FAILURE_HISTORY;
        }
        console.error(`[TaskQueue] Job "${job.name}" failed after ${job.attempt} attempt(s): ${message}`);
      }
    } finally {
      this.activeCount = Math.max(0, this.activeCount - 1);
      this._pump();
    }
  }

  /**
   * Waits for active/pending jobs up to `timeoutMs` during server shutdown.
   */
  async drain(timeoutMs = 5000) {
    this.isDraining = true;
    if (this.activeCount === 0 && this.queue.length === 0) return;

    await Promise.race([
      new Promise((resolve) => {
        this.drainWaiters.push(resolve);
      }),
      new Promise((resolve) => {
        const t = setTimeout(resolve, timeoutMs);
        if (typeof t.unref === 'function') t.unref();
      }),
    ]);
  }

  getStats() {
    return {
      concurrencyLimit: MAX_CONCURRENCY,
      queued: this.queue.length,
      active: this.activeCount,
      isDraining: this.isDraining,
      ...this.stats,
      recentFailures: this.recentFailures.slice(0, 10),
    };
  }
}

export const taskQueue = new BackgroundTaskQueue();
export default taskQueue;
