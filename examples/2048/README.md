# 2048 example

| Script | What it does |
| --- | --- |
| `cheat2048.user.js` | Adds a "Bot" button to [play2048.co](https://play2048.co): click it and an expectimax bot plays the game for you. |

It works only on **https://play2048.co**. To try it, install it with `da write cheat2048 cheat2048.user.js`, open play2048.co, and click **Bot: off** in the bottom-left corner.

The bot is written in Rust and compiled to WebAssembly; the script carries it as base64 (`WASM_B64`). The source and the build (`build.sh`) are in [kemalilketuna/cheat2048](https://github.com/kemalilketuna/cheat2048).

How it works:

- The site draws the board in a worker on an `OffscreenCanvas`, so there is no board in the DOM. The script hooks `Worker.prototype.postMessage` at document-start (`@world main`) and reads the game state the page sends that worker on every move.
- Four workers each score one move (up, down, left, right) in parallel; the best one is pressed as an arrow key.
- On a game over or the win dialog it waits until you continue.
