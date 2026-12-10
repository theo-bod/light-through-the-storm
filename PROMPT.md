# The prompt

The Golden Line was built by Claude Sonnet Next in Claude Code. Everything below is what was typed,
unedited.

## The brief

Pasted in as the first message, with this goal set alongside it:

```text
F:\sonnet-next\index.html runs as an endless cinematic train ride, director mode records cleanly at 60fps, and the critic's last round found nothing major (or 5 rounds are done).
```

```text
build an endless cinematic train ride in the browser, in F:\sonnet-next. everything made in code: train, terrain, trees, water, sky, sound. no image files, no 3d model files.

the feeling: a beautiful old passenger train crossing the countryside at golden hour, like the opening shot of a movie. warm low sun, long shadows, haze in the valleys, light flickering through trees.

the world is endless and procedural: wheat fields, rivers, a long stone bridge over a valley, pine forests, tunnels through hills, small towns with a station, lakes reflecting the sky. it never repeats in a way you'd notice.

cinematic cameras (this is the most important part):
- drone chase from the side and above, slowly drifting
- low shot by the tracks as the train thunders past
- wide shot on the bridge, train small in a huge valley
- inside the carriage, window seat, warm light on the seats
- the train coming out of a tunnel into blinding sunlight
director mode (press C): cuts between these shots on its own every 6-10 seconds with smooth moves, no UI at all, made for screen recording.
manual mode: number keys pick a camera, mouse looks around, W/S changes speed.

time slowly goes from golden hour to sunset to dusk with the train's lights turning on. sound made in code: wheels on rails, wind, a distant horn in valleys.

realism over cartoon. it must look beautiful in the first second.

before building: use the world-taste skill (C:\Users\prase\.claude\skills\world-taste\SKILL.md) but don't wait for my answers, pick the dials yourself. download 6-10 real reference photos of trains in golden-hour countryside into refs\.

critic loop: a separate critic compares screenshots of each camera against refs\ side by side and lists what looks fake or ugly. fix and repeat. max 5 rounds. keep 60fps on an RTX 4060.
```

The art direction skill it names is public:
[world-taste](https://github.com/StarKnightt/world-taste).

## Added during the build

The film:

```text
when the goal is done, also render a cinematic video file yourself: sonnet-next-train.mp4 in this folder. 1920x1080, 60fps, H.264, about 60 seconds, with the sound clearly audible. use director mode's camera shots: open on the most beautiful golden hour wide shot, then the window seat, the bridge over the valley, trackside, coming out of the tunnel, and end at dusk with the train lights on. render frame by frame so it's perfectly smooth, no screen recording.
```

The HUD:

```text
before rendering the video, add a small polished HUD for manual mode only (hidden in director mode and in the video): time of day and weather in the top left, next station name and distance, train speed in km/h in the bottom right, a photo mode button that hides the UI, and a sound toggle. elegant, minimal, like a premium game.
```

Ending the critic loop. The first of these was replaced by the second a minute later:

```text
after this fix round, stop the critic loop. render the video using only the shots that look great: window seat, bridge over the valley, trackside, sunset in the fields, and both dusk shots. skip the drone and tunnel shots in the video if they still have problems. then save the stills.
```

```text
after this fix round, stop the critic loop. render the video with all the director shots, including the drone and tunnel, each as its own clean segment with a clear cut between shots, so bad ones can be trimmed later. open on the most beautiful golden hour shot. then save the stills.
```

```text
ignore my first message about skipping shots. follow the second one: include all director shots, including drone and tunnel, each as its own segment with a clear cut.
```
