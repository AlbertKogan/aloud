"""Thin command line over the Python API: parse arguments, print JSON."""

from __future__ import annotations

import json
import re
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated

import typer

from . import score as score_attempt

app = typer.Typer(add_completion=False, no_args_is_help=True, pretty_exceptions_enable=False)

Text = Annotated[str, typer.Option("--text", help="Phrase in French.")]
Ipa = Annotated[str | None, typer.Option("--ipa", help="Curated IPA, e.g. 'ʒ (ə) | v u'.")]


@contextmanager
def _errors():
    """Turn expected failures into one line on stderr and exit code 2."""
    from .audio import AudioDecodeError
    from .g2p import G2PError

    try:
        yield
    except (AudioDecodeError, G2PError) as error:
        typer.echo(f"error: {error}", err=True)
        raise typer.Exit(2) from error


def _echo_json(value) -> None:
    typer.echo(json.dumps(value, ensure_ascii=False, indent=2))


@app.command()
def score(
    text: Text,
    user: Annotated[Path, typer.Option("--user", help="Learner recording.")],
    ref: Annotated[Path | None, typer.Option("--ref", help="Reference recording.")] = None,
    ipa: Ipa = None,
    out: Annotated[Path | None, typer.Option("--out", help="Also write the report here.")] = None,
    debug: Annotated[bool, typer.Option("--debug", help="Write a .npz sidecar.")] = False,
) -> None:
    """Score one attempt."""
    debug_path = None
    if debug:
        debug_path = out.with_suffix(".npz") if out else Path(f"{user.stem}.debug.npz")
    with _errors():
        report = score_attempt(text, user, ref, ipa, debug_path=debug_path)
    if out:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(report.to_json() + "\n", encoding="utf-8")
    typer.echo(report.to_json())


@app.command()
def phonemes(text: Text, ipa: Ipa = None) -> None:
    """Print the expected phonemes per word. Optional ones are in parentheses."""
    from . import g2p

    with _errors():
        phrase = g2p.phonemize_phrase(text, ipa)
    _echo_json(
        [
            {
                "word": word,
                "phonemes": " ".join(
                    f"({p.symbol})" if p.optional else p.symbol
                    for p in phrase.phonemes
                    if p.word_index == index
                ),
            }
            for index, word in enumerate(phrase.words)
        ]
    )


@app.command("check-ref")
def check_ref(
    text: Text,
    ref: Annotated[Path, typer.Option("--ref", help="Reference recording.")],
    ipa: Ipa = None,
) -> None:
    """Check that a reference recording matches the text."""
    from . import audio, g2p, reference_check, report

    with _errors():
        phrase = g2p.phonemize_phrase(text, ipa)
        prepared = audio.load(ref)
    if prepared.error:
        _echo_json({"text": text, "status": prepared.error, "accuracy": None, "warnings": []})
        return
    analysis = report.analyze(prepared, phrase)
    warning = reference_check.check(analysis)
    _echo_json(
        {
            "text": text,
            "status": "ok",
            "accuracy": analysis.accuracy,
            "warnings": [warning.model_dump()] if warning else [],
        }
    )


@app.command()
def batch(
    manifest: Annotated[Path, typer.Option("--manifest", help="JSON list of attempts.")],
    out: Annotated[Path, typer.Option("--out", help="Directory for the reports.")],
    debug: Annotated[bool, typer.Option("--debug", help="Write .npz sidecars.")] = False,
) -> None:
    """Score many attempts, for calibration.

    The manifest is a list, or {"attempts": [...]}, of
    {"id", "text", "user", "ref"?, "ipa"?}. Audio paths are relative to it.
    """
    data = json.loads(manifest.read_text(encoding="utf-8"))
    attempts = data.get("attempts") if isinstance(data, dict) else data
    if not isinstance(attempts, list) or not attempts:
        typer.echo('error: manifest needs a non-empty list or "attempts" key', err=True)
        raise typer.Exit(2)

    ids = [str(a.get("id", "")) for a in attempts]
    # The id becomes a file name, so it must not contain path separators.
    bad = [i for i in ids if not re.fullmatch(r"\w[\w.\-]*", i)]
    duplicated = sorted({i for i in ids if ids.count(i) > 1})
    if bad or duplicated:
        typer.echo(
            f"error: ids must be safe file names (bad: {bad}) and unique (repeated: {duplicated})",
            err=True,
        )
        raise typer.Exit(2)

    out.mkdir(parents=True, exist_ok=True)
    base = manifest.parent
    failed = {}
    for name, item in zip(ids, attempts):
        try:
            report = score_attempt(
                item["text"],
                base / item["user"],
                base / item["ref"] if item.get("ref") else None,
                item.get("ipa"),
                debug_path=out / f"{name}.npz" if debug else None,
            )
        except Exception as error:  # one bad attempt must not stop the batch
            failed[name] = f"{type(error).__name__}: {error}"
            typer.echo(f"{name}: {failed[name]}", err=True)
            continue
        (out / f"{name}.json").write_text(report.to_json() + "\n", encoding="utf-8")
    _echo_json({"scored": len(ids) - len(failed), "failed": failed})
    if failed:
        raise typer.Exit(1)


@app.command()
def serve(
    app_dir: Annotated[Path, typer.Option("--app", help="Folder of the web app.")] = Path(
        __file__
    ).resolve().parents[3] / "app",
    port: Annotated[int, typer.Option("--port")] = 8080,
) -> None:
    """Serve the web app on localhost and score recordings made in it."""
    from . import acoustic, web

    try:
        server = web.make_server(app_dir, port)
    except OSError as error:
        typer.echo(f"error: {error}", err=True)
        raise typer.Exit(2) from error
    typer.echo("Loading the model...")
    acoustic.load_model()
    typer.echo(f"Open http://localhost:{server.server_port}  (Ctrl+C stops)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    app()
