// Every frame loads this page. The frame's address says which part to show.

import { connectPlugin } from '@9hub/plugin-sdk/client';
import { PluginClientProvider } from '@9hub/plugin-sdk/react';
import type { JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { background } from './background.js';
import { KanjiView } from './KanjiView.js';
import { QuizCard } from './QuizCard.js';
import { Settings } from './Settings.js';
import { LoadingSpinner } from './Spinner.js';

const CONNECT_TIMEOUT_MS = 10_000;
const views: Record<string, () => JSX.Element> = { kanji: KanjiView, quiz: QuizCard, settings: Settings };

let root: ReturnType<typeof createRoot> | undefined;

function getRoot() {
  if (!root) root = createRoot(document.getElementById('app')!);
  return root;
}

function connectWithTimeout() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<Awaited<ReturnType<typeof connectPlugin>>>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out connecting to 9hub')), CONNECT_TIMEOUT_MS);
    connectPlugin(background).then(
      client => { clearTimeout(timer); resolve(client); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

async function main() {
  try {
    // Only the background frame receives commands; the handlers are idle elsewhere.
    const client = await connectWithTimeout();
    if (client.frame.role !== 'surface') return;
    const View = views[client.frame.surface.id];
    if (!View) {
      getRoot().render(<p className="kc-message" role="alert">Unknown view: {client.frame.surface.id}</p>);
      return;
    }
    getRoot().render(
      <PluginClientProvider client={client}>
        <View />
      </PluginClientProvider>,
    );
  } catch (reason) {
    const text = reason instanceof Error ? reason.message : String(reason);
    getRoot().render(
      <p className="kc-message" role="alert">
        {text}{' '}
        <button
          type="button"
          className="kc-btn"
          onClick={() => {
            getRoot().render(<LoadingSpinner label="Connecting" />);
            void main();
          }}
        >
          Retry
        </button>
      </p>,
    );
  }
}

void main();
