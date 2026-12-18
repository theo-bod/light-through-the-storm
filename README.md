# Light Through the Storm

A Willys MB on a wet field track while a storm breaks over the valley. It runs in your browser on WebGPU.

It is built on **[Golden Line](https://github.com/StarKnightt/golden-line)** by Prasenjit Nayak, a steam-train ride through a hand-built three.js world. This repo turns that ride into a drive.

**▶ Play it: https://theo-bod.github.io/light-through-the-storm/** (desktop Chrome or Edge, see [Recommended setup](#recommended-setup))

---

## Read it as three steps

The first three commits are the three steps, so you can see exactly what was added to what:

| Commit | What it adds |
|---|---|
| 1 · **Golden Line, as published** | Prasenjit's upstream commit `956bb2f`, unchanged (MIT). |
| 2 · **Drive mode** | A Willys MB you can drive anywhere on the ride's own ground: `src/drive/` (`drive.js`, `trample.js`, `jeep.glb`, `jeep.json`) and small patches in `main.js`, `world/config.js`, `vegetation/grass.js` and `vegetation/trees.js`. |
| 3 · **Light Through the Storm** | The field track, rain, mud, the storm sky, pines, lighting, sound and the F2 panel. |

```sh
git log --stat                   # the steps
git diff 7655d68 11593e5 -- src  # what drive mode changed in Golden Line
git diff 11593e5 c72b84a -- src  # what Light Through the Storm changed
```

Each commit's root `index.html` is that step's playable build, so you can open any of them with a double click. A later commit made the added code MIT and corrected this README; the game in it is the same.

## Recommended setup

The game only runs on **WebGPU**. On desktop there is no WebGL fallback.

- **Browser:** a current desktop **Chrome** or **Edge**. It was made and tested in Chrome on Windows 11. Firefox and Safari now support WebGPU too, but they haven't been tested.
- **Hardware acceleration on:** in Chrome go to *Settings → System → Use graphics acceleration when available*. Then open `chrome://gpu`, which should say *WebGPU: Hardware accelerated*.
- **A dedicated graphics card.** On a laptop with two GPUs, make the browser use the high-performance one (Windows: *Settings → System → Display → Graphics*).
- **One big file:** the page is a single ~70 MB HTML file. The first load also compiles shaders, so give it a few seconds.
- **Phones and tablets** aren't supported by this build.

### Frame rate and settings

The game picks a resolution for your screen (*Auto*). Auto renders at up to 1.75× your window for a sharper picture, which costs frame rate. These numbers were measured in Chrome in a 1920 × 1080 window on an NVIDIA GeForce RTX 5080, driving in the chase camera (two test sessions, so each is a range):

| F2 → Camera → Resolution | Renders at | Frame rate |
|---|---|---|
| 1080p | 1920 × 1080 | 34–43 fps |
| 1440p (2K) | 2560 × 1440 | 26–32 fps |
| 4K | 3840 × 2160 | 17–20 fps |
| Auto (default) | 3360 × 1890 (1.75× a 1080p window) | 20–23 fps |

- **For smooth driving**, press **F2 → Camera → Resolution → 1080p**. Your browser remembers the choice.
- **Resolution matters most.** Pressing **U** turns off the live screen-space light (GI and AO), but it gains only a little: at 1080p it ran at 36 fps with it off against 34 fps with it on, measured back to back on the same PC. It's worth trying on a slower card. To start with it off, add `?gi=0` to the address.
- **F8** shows the frame rate.
- **For stills**, use 1440p or 4K, or *F2 → Passes → Save 4K PNG*.

## Controls

| Key | |
|---|---|
| **W / S** or arrows | drive, brake, reverse |
| **A / D** | steer |
| **Space** | handbrake |
| drag / scroll | look around / closer or farther |
| **V** | next camera |
| **F** | 2.35:1 or 16:9 framing |
| **R** | Jeep back to the start · **Shift+R** restarts everything |
| **N** | wipe the lens, rain on or off |
| **K** | lightning |
| **L** | hold blue hour |
| **M** | sound on or off |
| **H** | photo mode (hides the interface) |
| **F2** | panel: environments, camera, Jeep, resolution, render passes, Save 4K PNG |
| **U** · **G** · **O** | compare: live GI & AO · baked field light · storm cloud volume |
| **F8** | frame rate |

A gamepad works too.

## How it's made

Everything except a few scanned textures, the sky painting and the Jeep model is made in code, as in Golden Line. Good places to start reading:

| File | What it does |
|---|---|
| `src/drive/drive.js` | The Jeep: driving, wheel contacts on the ride's own height function, the cameras |
| `src/drive/clay.js` | Tyre impressions in soft clay. All four tyres stamp a 2 cm soil buffer that wraps as you drive |
| `src/drive/trample.js` | Grass that gives way under the body and the tyres |
| `src/world/fieldPath.js` | The field track's line through the valley |
| `src/render/weather.js` | Rain, splashes, and drops and mud on the lens |
| `src/render/banks.js` | Storm clouds and ground mist, ray-marched through a 96³ noise volume in front of the painted sky |
| `src/render/lane.js` | Light along the track, baked offline: open sky and first-bounce light at 207,400 points, stored as half floats |
| `src/render/squallLight.js`, `stormFill.js` | Lightning, and storm light that follows the sky |
| `src/vegetation/pines.js`, `fieldPlants.js`, `crop-shadow.js` | Pines with layered wind, the field plants, contact shade under the crop |
| `src/audio/jeep.js` | The engine, tyres and rain, synthesised with Web Audio (no recordings) |
| `src/desk.js` | The F2 panel |

To run it from source you need [Node.js](https://nodejs.org) and [pnpm](https://pnpm.io):

```sh
pnpm install
pnpm dev     # live development server
pnpm build   # rebuilds the single-file index.html at the root
```

## Licence

**The code is open source (MIT):** Golden Line's code and everything this project adds to it. Use it for anything, and keep the copyright notices.

**The art is not:** the Jeep model, the storm sky, the loading still and the environment previews are CC BY-NC 4.0. You may share them with credit, but not use them commercially. For that, contact @TheRealTheoBod on X (https://x.com/TheRealTheoBod).

See [LICENSE.md](LICENSE.md) for which licence covers what.

## Credits

- **Golden Line** by [Prasenjit Nayak](https://prasen.dev) ([StarKnightt](https://github.com/StarKnightt)), MIT. His original README is kept as [GOLDEN-LINE.md](GOLDEN-LINE.md). Built with [three.js](https://threejs.org) (MIT) and Vite.
- **Textures** from [Poly Haven](https://polyhaven.com) (CC0): forrest_ground_03, gravel (Dimitrios Savva), gravel_road (Amal Kumar), tree_bark_03 and grass_path_3 (Rob Tuytel), leafy_grass (Charlotte Baglioni). **Pine Tree 01** by Rico Cilliers and Rob Tuytel (CC0).
- **[ProcThreeTree](https://github.com/SamG-Coder/ProcThreeTree)** by SamG-Coder, MIT.
- **Storm sky:** painted with FLUX (Black Forest Labs) from a frame of this drive. The picture carries its C2PA content credentials.
- **Jeep:** a Willys MB modelled from the US War Department manual TM 9-803 (1944).

"Jeep" and "Willys" are trademarks of FCA US LLC (Stellantis). This project is not affiliated with or endorsed by them.
