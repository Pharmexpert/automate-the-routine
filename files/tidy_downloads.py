# Tidies a folder: pictures, PDFs and spreadsheets go into their own
# folders, sorted by year.
# Without the word --do it only SHOWS what it would do.
# It never deletes anything.

import argparse
import json
import uuid
from datetime import datetime
from pathlib import Path

# Which file endings belong to which folder. You can add more here.
GROUPS = {
    "Pictures": [".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".bmp", ".tif", ".tiff"],
    "PDFs": [".pdf"],
    "Spreadsheets": [".xls", ".xlsx", ".xlsm", ".ods", ".csv"],
}

# The log is kept in the folder that is being tidied. Do not remove it:
# the undo needs it.
LOG_NAME = "tidy_log.jsonl"


def group_for(file):
    """Find the right folder name for a file, or None if we leave it alone."""
    for group, endings in GROUPS.items():
        if file.suffix.lower() in endings:
            return group
    return None


def free_name(target, taken):
    """If the name is already used, try 'name (2)', 'name (3)' and so on."""
    candidate = target
    number = 2
    while candidate.exists() or str(candidate).lower() in taken:
        candidate = target.with_name(f"{target.stem} ({number}){target.suffix}")
        number += 1
    return candidate


def move(source, target):
    """Move one file. Refuse if something is already at the new place."""
    if target.exists():
        raise FileExistsError("a file with this name is already there")
    target.parent.mkdir(parents=True, exist_ok=True)
    source.rename(target)


def write_log(log, entry):
    """Add one line to the end of the log."""
    entry["time"] = datetime.now().isoformat(timespec="seconds")
    with open(log, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def tidy(folder, log, do_it):
    # First make the full plan, without touching anything.
    plan = []
    taken = set()
    for file in sorted(folder.iterdir()):
        # Leave folders, shortcuts and hidden files alone.
        if file.is_symlink() or not file.is_file() or file.name.startswith("."):
            continue
        group = group_for(file)
        if group is None:
            continue
        year = str(datetime.fromtimestamp(file.stat().st_mtime).year)
        target = free_name(folder / group / year / file.name, taken)
        taken.add(str(target).lower())
        plan.append((file, target))

    done = 0
    for file, target in plan:
        print(f"{file.name}  ->  {target.relative_to(folder)}")
        if do_it:
            try:
                # Write the log line first, so no move can go unrecorded.
                write_log(log, {"action": "move", "id": uuid.uuid4().hex,
                                "from": str(file), "to": str(target)})
                move(file, target)
                done += 1
            except OSError as problem:
                print(f"   NOT MOVED: {problem}")

    if do_it:
        print(f"\nMoved {done} of {len(plan)} files. Log: {log}")
    else:
        print(f"\n{len(plan)} files would be moved. Nothing was changed.")
        print("To really move them, add --do")


def undo(log, do_it):
    if not log.exists():
        print("There is no log here, so there is nothing to undo.")
        return

    # Read the log and find all moves that were not undone yet.
    moves = []
    undone = set()
    with open(log, encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            entry = json.loads(line)
            if entry["action"] == "move":
                moves.append(entry)
            else:
                undone.add(entry["id"])
    open_moves = [m for m in moves if m["id"] not in undone]

    count = 0
    # Go backwards: the last move is undone first.
    for entry in reversed(open_moves):
        now = Path(entry["to"])
        before = Path(entry["from"])
        if not now.exists():
            print(f"SKIPPED, no longer there: {now}")
            continue
        print(f"{now}  ->  {before}")
        if do_it:
            try:
                move(now, before)
                write_log(log, {"action": "undone", "id": entry["id"]})
            except OSError as problem:
                print(f"   NOT MOVED BACK: {problem}")
                continue
        count += 1

    if do_it:
        print(f"\nMoved {count} files back.")
    else:
        print(f"\n{count} files would be moved back. Nothing was changed.")
        print("To really move them back, add --do")


def main():
    parser = argparse.ArgumentParser(description="Tidy the Downloads folder.")
    parser.add_argument("--do", action="store_true", dest="do_it",
                        help="really do it; without this word it only lists")
    parser.add_argument("--undo", action="store_true",
                        help="move everything back")
    parser.add_argument("--folder", default=str(Path.home() / "Downloads"),
                        help="another folder, for example a test folder")
    options = parser.parse_args()

    folder = Path(options.folder).expanduser().resolve()
    if not folder.is_dir():
        print(f"I cannot find this folder: {folder}")
        return

    log = folder / LOG_NAME
    if options.undo:
        undo(log, options.do_it)
    else:
        tidy(folder, log, options.do_it)


if __name__ == "__main__":
    main()
