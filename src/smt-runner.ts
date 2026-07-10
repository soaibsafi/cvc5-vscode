import * as path from 'path';

(async () => {
  try {
    // Read SMT2 code from stdin
    process.stdin.setEncoding('utf-8');
    let code = '';
    for await (const chunk of process.stdin) {
      code += chunk;
    }

    // Capture stdout and stderr output from the WASM module
    let stdoutBuffer = '';
    let stderrBuffer = '';

    const wasmPath = path.join(__dirname, '..', 'lib', 'cvc5.wasm');

    // Track position for feeding input to the WASM module's stdin
    let inputPos = 0;

    // Initialize and run cvc5 WASM module
    // The module runs main() automatically with the provided arguments.
    // Input is fed via the custom stdin function char-by-char.
    // If arguments were passed via CLI (from extension settings or terminal), use them.
    // Otherwise fall back to default developer-friendly flags (--produce-models --incremental).
    const cliArgs = process.argv.slice(2);
    const solverArgs = cliArgs.length > 0 ? cliArgs : ['--produce-models', '--incremental'];

    const Module = require(path.join(__dirname, '..', 'lib', 'cvc5.js'));
    try {
      await Module({
        locateFile: (file: string) => {
          if (file === 'cvc5.wasm') {
            return wasmPath;
          }
          return file;
        },
        print: (text: string) => {
          stdoutBuffer += text + '\n';
        },
        printErr: (text: string) => {
          stderrBuffer += text + '\n';
        },
        stdin: () => {
          if (inputPos < code.length) {
            return code.charCodeAt(inputPos++);
          }
          return null; // EOF
        },
        arguments: ['--lang', 'smt2', ...solverArgs],
      });
    } catch (e: any) {
      // Emscripten may throw on exit() — check if it's a normal exit
      if (e.status !== undefined && e.status === 0) {
        // Normal exit(0)
      } else if (e.name === 'ExitStatus' && e.status === 0) {
        // Normal exit(0)
      } else {
        // Real error — include any output we captured
        if (stdoutBuffer.trim()) {
          process.stdout.write(stdoutBuffer);
        }
        if (stderrBuffer.trim()) {
          process.stderr.write(stderrBuffer);
        } else {
          process.stderr.write(e.message || String(e));
          process.stderr.write('\n');
        }
        process.exit(1);
      }
    }

    // Output results
    if (stdoutBuffer.trim()) {
      process.stdout.write(stdoutBuffer);
    }
    if (stderrBuffer.trim()) {
      process.stderr.write(stderrBuffer);
    }

    process.exit(0);
  } catch (e: any) {
    process.stderr.write(`Error: ${e.message || e}\n`);
    process.exit(1);
  }
})();
