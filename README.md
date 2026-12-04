# usage-band

A Claude Code mod that draws one line above the prompt with your rate-limit usage, how long until each window resets, and the estimated cost of the current session:

```
5h ▰▰▰▰▱ 90% · 32m left  |  7d ▰▰▱▱▱ 45% · 3d 4h00m left  |  ~$0.30 session (est.)
```

Each window turns green under 50%, yellow from 50%, red from 80%. The countdowns tick every second (seconds show under 10 minutes), and the numbers refresh after each turn.
> Unofficial. Not affiliated with or endorsed by Anthropic.

## Usage log

The **Usage log** button on the band opens a log of your 5 most recent prompts: the model and effort each ran with, how many points of the 5h and 7d windows it took, and its estimated cost. Above it, an average per prompt for each model and effort pair, so you can compare, say, Sonnet medium against Opus medium. **Clear log** starts it over.

A prompt's points are the window's percent after it minus before it, so anything else using the same account at the same time (another session, claude.ai) counts too. A short prompt can show -0.0%.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install usage-band --marketplace liamchinh/usage-band
```

Answer `y` to add the marketplace, then pick a scope. From a shell:

```
claude plugin install usage-band --marketplace liamchinh/usage-band
```

Or add the marketplace first and install from it:

```
/plugin marketplace add liamchinh/usage-band
/plugin install usage-band@usage-band
```

Requires a Claude Code build with mod support (hooks modules and `ui.render`). Tested on Claude Code 2.1.336. An older build without the mod API will not load it.

## Where it shows

- Claude Code in a terminal
- The Claude desktop app's Code tab

Other surfaces, including project threads running over Remote Control, do not draw it.

## What it reads

Only what Claude Code already hands the mod for the current session: the rate-limit windows (percent used and reset time) and the session's cost estimate. It keeps them in session state to draw the line. The usage log (time, model, effort, points, cost and the first 80 characters of each prompt, last 100 prompts) is kept in the mod's own store, a JSON file under your Claude Code configuration directory. It makes no network requests and sends nothing anywhere.

## Known limitations

- The 7d segment appears only when Claude Code reports a weekly window for your account. Otherwise you see the 5h segment alone.
- The cost is Claude Code's client-side estimate, not your bill. Billing on the server is the final word.
- The mod API is new and may change, which can break this mod until it is updated.
- Maintained on a best-effort basis.

## Uninstall

```
claude plugin uninstall usage-band@usage-band
claude plugin marketplace remove usage-band
```

## Develop

```
claude plugin test .
claude plugin validate .
```

## License

MIT
