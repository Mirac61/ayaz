<script lang="ts">
  import { onDestroy } from "svelte";
  import { backend, reconnectManager } from "../core/backend";
  import type { ConnectionState } from "../core/reconnect";

  interface Props {
    host?: string;
  }

  let { host = typeof location !== "undefined" ? location.host : "remote" }: Props = $props();
  let connState = $state<ConnectionState>(reconnectManager.getState());

  const unsub = reconnectManager.subscribe((next) => {
    connState = next;
  });

  onDestroy(() => {
    unsub();
  });
</script>

{#if connState === "reconnecting"}
  <div class="reconnect-banner" role="status" aria-live="polite">
    <span>Reconnecting to {host}…</span>
  </div>
{:else if connState === "disconnected"}
  <div class="reconnect-banner disconnected" role="alert">
    <span>Disconnected from {host}</span>
    <div class="actions">
      <button type="button" onclick={() => reconnectManager.retryNow()}>Reconnect</button>
      <button type="button" onclick={() => void backend.closeWindow()}>Close</button>
    </div>
  </div>
{/if}

<style>
  .reconnect-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 12px;
    background: var(--bg-warning, #3b2e1a);
    color: var(--fg-warning, #ffd27d);
    font-size: 12px;
    border-bottom: 1px solid var(--border, rgba(255, 255, 255, 0.12));
  }

  .reconnect-banner.disconnected {
    background: var(--bg-error, #3f1d1d);
    color: var(--fg-error, #ff9e9e);
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  button {
    padding: 2px 8px;
    border-radius: 4px;
    border: 1px solid currentColor;
    background: transparent;
    color: inherit;
    font-size: 12px;
    cursor: pointer;
  }
</style>
