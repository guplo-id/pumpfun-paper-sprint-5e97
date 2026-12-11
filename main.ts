// Entry point: the grader runs `node main.ts`. Strategy in strategy.ts,
// protocol in the vendored kit SDK (vendor/makefun-bot.ts, byte-identical
// to the kit's sdk/ts file).

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
