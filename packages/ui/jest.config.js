module.exports = {
    roots: ['<rootDir>/src'],
    testEnvironment: '<rootDir>/../../scripts/test-temp-environment.cjs',
    testMatch: ['<rootDir>/src/**/*.test.js'],
    testPathIgnorePatterns: ['/node_modules/', '/build/'],
    moduleNameMapper: {
        '\\.(css|less|scss|sass|svg|png|jpg|jpeg|gif|webp)$': '<rootDir>/src/__mocks__/styleMock.js',
        '^@/(.*)$': '<rootDir>/src/$1',
        // marked's package entry is ESM only; Jest loads its UMD build, which has the same API.
        '^marked$': '<rootDir>/node_modules/marked/lib/marked.umd.js'
    },
    transform: {
        // css-what@8+ is ESM-only; transform its .js under node_modules and the pnpm store.
        '(?:^|[\\\\/])node_modules[\\\\/](?:\\.pnpm[\\\\/][^\\\\/]+[\\\\/]node_modules[\\\\/])?css-what[\\\\/].+\\.js$': [
            'babel-jest',
            { presets: [['@babel/preset-env', { targets: { node: 'current' } }]] }
        ],
        '^.+\\.jsx?$': 'babel-jest',
        // ArrayRenderer imports the row-id helper, which is TypeScript. Strip types only.
        '^.+\\.tsx?$': ['babel-jest', { presets: [['@babel/preset-env', { targets: { node: 'current' } }], '@babel/preset-typescript'] }],
        // HarnessRunTrace imports the harness trace module, which is ESM. The UI babel preset leaves import syntax alone.
        '^.+\\.mjs$': ['babel-jest', { presets: [['@babel/preset-env', { targets: { node: 'current' } }]] }]
    },
    transformIgnorePatterns: ['/node_modules/(?!.*(?:/css-what/|\\.pnpm/css-what@)|css-what/)']
}
