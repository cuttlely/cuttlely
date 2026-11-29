import { existsSync } from 'fs'
import path from 'path'
import { runtimeState } from '../../utils/runtimeAvailability'

export function importVerifyPython(
    env: NodeJS.ProcessEnv = process.env,
    bundledPython = path.resolve(__dirname, '../../../../../hermes/.venv/bin/python'),
    fileExists: (file: string) => boolean = existsSync
): string {
    const configured = String(env.HERMES_PYTHON || '').trim()
    if (configured) return configured
    return fileExists(bundledPython) ? bundledPython : 'python3'
}

const pdfChecks = {
    available: 'import reportlab',
    render: 'import io\nfrom reportlab.pdfgen import canvas\nbuf = io.BytesIO()\nc = canvas.Canvas(buf)\nc.drawString(72, 720, "Verification sample")\nc.save()\nassert buf.tell() > 50'
}

export function pdfProbeCommand(check: keyof typeof pdfChecks, env = process.env, native = runtimeState() === 'native') {
    const code = pdfChecks[check]
    if (!native) return { executable: importVerifyPython(env), args: ['-c', code], env }

    // Use the same system interpreter and installed report wheels as native PDF output.
    // The directory is an operator setting passed as one argument; no upload or flow supplies code.
    const command =
        'import sys\nfrom pathlib import Path\nassets = Path(sys.argv[1]).resolve()\nassert assets.is_dir()\nsys.path.insert(0, str(assets))\n' +
        code
    return {
        executable: '/usr/bin/python3',
        args: ['-ISB', '-c', command, env.CUTTLELY_NATIVE_REPORT_ASSETS || '/opt/cuttlely-report-assets'],
        env: { LANG: 'C.UTF-8', HOME: '/nonexistent', PATH: '/usr/bin:/bin' }
    }
}
