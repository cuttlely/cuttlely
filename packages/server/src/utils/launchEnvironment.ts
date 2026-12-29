// Capture the original inputs before settings, CLI flags and runtime defaults change process.env.
// Only the replacement process receives these values. Never log them or pass them to helpers.
export const launchEnvironment = { ...process.env }
