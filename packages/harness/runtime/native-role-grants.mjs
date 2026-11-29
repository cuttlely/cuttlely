const deferredGrants = [
    ['shell', 'shell'],
    ['browser', 'browser'],
    ['codeExecution', 'code execution']
]

export function deferredCapabilities(specialist) {
    return deferredGrants.filter(([key]) => specialist[key]).map(([, label]) => label)
}
