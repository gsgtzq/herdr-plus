#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
set -eu
mode=$1
export HERDR_APP_HOME="$2"
shift 2

find_herdr() {
    command -v herdr-app || {
        for candidate in "$HOME/.local/bin/herdr-app" "$HOME/Applications/Herdr.app/Contents/MacOS/Herdr" /Applications/Herdr.app/Contents/MacOS/Herdr; do
            if [ -x "$candidate" ]; then printf '%s\n' "$candidate"; return; fi
        done
        echo 'herdr-app was not found' >&2
        return 1
    }
}

focus_agent() {
    cli=$1
    address=$2
    # A bare launch raises the existing window for this app home, or starts it.
    if "$cli" status >/dev/null 2>&1; then
        "$cli" do agent.focus --terminal "$address" >/dev/null 2>&1 || :
        exec "$cli"
    fi
    "$cli" </dev/null >/dev/null 2>&1 &
    attempt=0
    until "$cli" do agent.focus --terminal "$address" >/dev/null 2>&1; do
        attempt=$((attempt + 1))
        [ "$attempt" -lt 40 ] || return 0
        sleep .25
    done
}

shell_arg() {
    escaped=$(printf '%s' "$1" | sed "s/'/'\\\\''/g")
    printf "'%s'" "$escaped"
}

case "$mode" in
    focus) focus_agent "$@" ;;
    macos)
        cli=$(find_herdr)
        # terminal-notifier invokes /bin/sh -c on click, without the sender's PATH.
        route="/bin/sh $(shell_arg "$0") focus $(shell_arg "$HERDR_APP_HOME") $(shell_arg "$cli") $(shell_arg "$1")"
        title=$2
        body=$3
        # NSUserDefaults otherwise treats these leading characters as option or plist syntax.
        case "$title" in [-\[\(\{\"\\]*) title="\\$title" ;; esac
        case "$body" in [-\[\(\{\"\\]*) body="\\$body" ;; esac
        exec terminal-notifier -title "$title" -message "$body" -execute "$route"
        ;;
    linux)
        cli=$(find_herdr)
        if ! notify-send --help | grep -q -- '--action'; then
            echo 'Clickable notifications require notify-send from libnotify 0.8 or newer' >&2
            exit 1
        fi
        # Keep listening for the desktop action after the mod task has returned.
        nohup /bin/sh "$0" linux-wait "$HERDR_APP_HOME" "$cli" "$@" </dev/null >/dev/null 2>&1 &
        ;;
    linux-wait)
        action=$(notify-send --app-name='Herdr Plus' --action='default=Open agent' -- "$3" "$4")
        if [ "$action" = default ]; then focus_agent "$1" "$2"; fi
        ;;
esac
