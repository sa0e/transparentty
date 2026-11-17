#!/usr/bin/env fish
# Brings this checkout's build up to date, so the bun commands need not be remembered.
#
#   ./update.fish            install, build and menu: what to run after main has moved
#   ./update.fish check      typecheck, lint and tests
#   ./update.fish open       build, then open the window from here
#   ./update.fish install build ...   any steps, in the order given
#   ./update.fish help       this list
#
# The steps:
#   install  bun install: the packages of the harness, the page (gui/) and the window (desktop/)
#   build    the page into gui/dist/ and the window's shell into desktop/dist/
#   menu     add or refresh transparentty in the app menu, starting from this checkout
#   check    bun run check
#   open     bun run desktop: build, then open the window
#
# A running window keeps the page it started with: close it and start it again to see a new build.

set -g self (path resolve (status filename))
cd (path dirname $self); or exit 1

function step --argument-names name
    set_color --bold
    echo "== $name"
    set_color normal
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
            bun run desktop:install
        case check
            step "Checking: types, lint, tests (bun run check)"
            bun run check
        case open
            step "Building and opening the window (bun run desktop)"
            bun run desktop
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
if test (count $steps) -eq 0
    set steps install build menu
end
if contains -- help $steps; or contains -- --help $steps; or contains -- -h $steps
    # The comment at the top of this file, up to its first empty line.
    sed -n '2,/^$/p' $self | string replace -r '^# ?' ''
    exit 0
end

for name in $steps
    run_step $name
    or begin
        set_color red
        echo "Stopped: the step \"$name\" failed." >&2
        set_color normal
        exit 1
    end
end

set_color green
echo "Done: "(string join ", " $steps)"."
set_color normal
if not contains -- open $steps; and not contains -- check $steps
    echo "Close the window and start it again from the app menu to see the new build."
end
