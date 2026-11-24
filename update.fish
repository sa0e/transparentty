#!/usr/bin/env fish
# Brings this checkout's build up to date, so the bun commands need not be remembered.
#
#   ./update.fish            install, build and menu: what to run after main has moved
#   ./update.fish --reset    reset, then install, build and menu: as a fresh install starts
#   ./update.fish check      typecheck, lint and tests
#   ./update.fish open       build, then open the window from here
#   ./update.fish install build ...   any steps, in the order given
#   ./update.fish help       this list
#
# The steps:
#   install  bun install: the packages of the harness, the page (gui/) and the window (desktop/)
#   build    the page into gui/dist/ and the window's shell into desktop/dist/
#   menu     add or refresh transparentty in the app menu, starting from this checkout;
#            refused in a linked worktree, or where git cannot tell, as the app menu would
#            then start the window from the worktree
#   check    bun run check
#   open     bun run desktop: build, then open the window
#   reset    delete for good, once you type yes, everything the harness and its window keep:
#            your prompts, profiles, sessions and memory, your settings with their API keys
#            (settings.json), and the window's settings and layout.
#            The window must be closed. The harness then writes its stock prompts again, as on
#            a fresh install. Each project's own .transparentty/ folder is not touched.
#
# A running window keeps the page it started with: close it and start it again to see a new build.

set -g self (path resolve (status filename))
cd (path dirname $self); or exit 1

function step --argument-names name
    set_color --bold
    echo "== $name"
    set_color normal
end

# Deletes what the harness keeps (in the data folder) and what its window keeps (in the
# config folder, Electron's own), once the user has seen the list and typed yes.
function reset_data
    set -l data_home $XDG_DATA_HOME
    test -n "$data_home"; or set data_home $HOME/.local/share
    set -l config_home $XDG_CONFIG_HOME
    test -n "$config_home"; or set config_home $HOME/.config
    # Never a relative or root path: the script runs from the checkout, and rm must not guess.
    if not string match -qr '^/.+' -- $data_home; or not string match -qr '^/.+' -- $config_home
        echo "No data or config folder to reset: set HOME, or XDG_DATA_HOME and XDG_CONFIG_HOME." >&2
        return 1
    end
    set -l data $data_home/transparentty
    set -l window $config_home/transparentty

    # A running window holds its storage open, and its agent writes to the sessions.
    set -l settings $window/desktop.json
    if test -f $settings
        set -l port (string match -rg '"port"\s*:\s*(\d+)' <$settings)
        if test -n "$port"
            and bun -e "await fetch('http://127.0.0.1:$port/', { signal: AbortSignal.timeout(1000) })" 2>/dev/null
            echo "The window is open: its agent answers on port $port. Close it, then reset." >&2
            return 1
        end
    end

    set -l found
    for folder in $data $window
        test -e $folder; and set -a found $folder
    end
    if test (count $found) -eq 0
        echo "Nothing to reset: neither $data nor $window exists."
        return 0
    end
    echo "These will be deleted for good:"
    if test -d $data
        echo "  $data"
        for part in $data/*
            echo "    "(path basename $part)": "(count (find $part -type f))" files"
        end
    end
    if test -d $window
        echo "  $window: the window's settings, layout and storage, "(count (find $window -type f))" files"
        # The settings sheet's file (ADR-0049): named, so no one deletes their keys unawares.
        test -f $window/settings.json; and echo "    settings.json: your settings, API keys included"
    end
    read -l -P "Type yes to delete them: " answer
    if test "$answer" != yes
        echo "Nothing was deleted." >&2
        return 3
    end
    rm -rf -- $found; or return 1
    echo "Deleted. The harness writes each stock prompt again when it first needs it."
end

# What this checkout is: "linked", a linked worktree, which has a git folder of its own
# apart from the repository's shared one; "primary"; or "unknown", when git cannot read it.
# A folder with no .git of its own is primary. git's variables are set aside, so the answer
# is about this folder: a hook or an alias run in a worktree exports that worktree's GIT_DIR.
function checkout_kind
    if not test -e .git
        echo primary
        return
    end
    if not command -q git
        echo unknown
        return
    end
    set -l git env -u GIT_DIR -u GIT_COMMON_DIR -u GIT_WORK_TREE git
    set -l own ($git rev-parse --absolute-git-dir 2>/dev/null)
    or begin
        echo unknown
        return
    end
    set -l shared ($git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
    or begin
        echo unknown
        return
    end
    if test "$own" = "$shared"
        echo primary
    else
        echo linked
    end
end

function run_step --argument-names name
    switch $name
        case install
            step "Installing packages (bun install)"
            bun install
        case build
            step "Building the page (bun run gui:build)"
            bun run gui:build; or return 1
            step "Building the window's shell (bun run --cwd desktop build)"
            bun run --cwd desktop build
        case menu
            step "Adding transparentty to the app menu (bun run desktop:install)"
            switch (checkout_kind)
                case linked
                    echo "This checkout is a linked worktree, so the app menu would start the window from it. Run the menu step from the primary checkout." >&2
                    return 4
                case unknown
                    echo "git cannot read this checkout, so it cannot tell whether it is a linked worktree, which the app menu must not start the window from. Run the menu step once git can read it." >&2
                    return 4
            end
            bun run desktop:install
        case check
            step "Checking: types, lint, tests (bun run check)"
            bun run check
        case open
            step "Building and opening the window (bun run desktop)"
            bun run desktop
        case reset
            step "Resetting to a fresh install: prompts, profiles, sessions, settings, the window's state"
            reset_data
        case '*'
            echo "No step named \"$name\"." >&2
            return 2
    end
end

if not command -q bun
    echo "bun is not on the PATH; install it from https://bun.sh first." >&2
    exit 1
end

set -l steps $argv
# --reset is the reset step ahead of the others given, or of the usual three.
set -l first
if contains -- --reset $steps
    set steps (string match -v -- --reset $steps)
    set first reset
end
if test (count $steps) -eq 0
    set steps install build menu
end
set steps $first $steps
if contains -- help $steps; or contains -- --help $steps; or contains -- -h $steps
    # The comment at the top of this file, up to its first empty line.
    sed -n '2,/^$/p' $self | string replace -r '^# ?' ''
    exit 0
end

for name in $steps
    run_step $name
    set -l result $status
    if test $result -ne 0
        set_color red
        # 3 is a step the user did not confirm, and 4 one that may not run here: neither is a failure.
        if test $result -eq 3
            echo "Stopped: the step \"$name\" was not confirmed." >&2
        else if test $result -eq 4
            echo "Stopped: the step \"$name\" cannot run here." >&2
        else
            echo "Stopped: the step \"$name\" failed." >&2
        end
        set_color normal
        exit 1
    end
end

set_color green
echo "Done: "(string join ", " $steps)"."
set_color normal
if contains -- build $steps; and not contains -- open $steps
    echo "Close the window and start it again from the app menu to see the new build."
end
