# Windows terminal transport

The Windows-only helper in `native/terminal-pty` hosts a real ConPTY session
through portable-pty. Microsoft documents the underlying
[pseudoconsole lifecycle](https://learn.microsoft.com/en-us/windows/console/creating-a-pseudoconsole-session)
and [resize API](https://learn.microsoft.com/en-us/windows/console/resizepseudoconsole).
Build it with `node scripts/build-terminal-pty.mjs` on Windows. The release
helper is copied to `native/terminal-pty/bin`. A debug build under
`native/terminal-pty/target/debug` is accepted for development.

Set the trusted command policy's `transport` to `conpty` for a compatible,
explicitly authorized command. The default remains pipes. The Git object
inspection API opts into ConPTY when the helper is available and uses a carriage
return for input. It falls back to pipes when the helper is absent.
ConPTY output combines stdout and stderr and can contain terminal control
sequences. The session reports its transport and accepts bounded resize
requests through `TerminalSessions.resize`. Missing helpers fail closed.

The helper runs the approved executable with a restricted environment, uses a
Windows job object for process-tree cleanup and accepts bounded control frames.
The host responds to the ConPTY cursor-position query. The session retains
existing output, time and input limits. A terminal is not an operating-system
sandbox. Authorizing a shell would grant the shell's operating-system
permissions, so the application must continue to restrict executable and
argument selection.

Windows integration tests exercise real ConPTY input, output, resize,
termination, Unicode and environment filtering. Run
`pnpm build` followed by
`pnpm exec tsx --test test/terminal-pty.test.ts test/git-batch-conpty.test.ts test/terminal-resize-api.test.ts`.
The Developer workspace provides a read-only xterm.js display and accessible
plain-text transcript. Input remains restricted to validated Git object IDs.
