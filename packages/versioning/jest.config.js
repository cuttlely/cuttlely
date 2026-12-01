module.exports = {
    preset: 'ts-jest',
    testEnvironment: '<rootDir>/../../scripts/test-temp-environment.cjs',
    roots: ['<rootDir>/src'],
    testRegex: '.*\\.test\\.tsx?$',
    moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
    setupFiles: ['<rootDir>/jest.env.js'],
    verbose: true
}
