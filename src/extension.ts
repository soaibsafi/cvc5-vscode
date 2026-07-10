import * as vscode from 'vscode';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';

let currentProcess: ChildProcessWithoutNullStreams | null = null;
let panel: vscode.WebviewPanel | undefined;

export function activate(context: vscode.ExtensionContext) {
	const runCommand = vscode.commands.registerCommand('cvc5.run', async (code?: string) => {
		const editor = vscode.window.activeTextEditor;
		if (editor) {
			if (!code) {
				code = editor.document.getText();
			}

			const config = vscode.workspace.getConfiguration('cvc5');
			const timeout = config.get<number>('timeout') ?? 60000;
			const showSolveTime = config.get<boolean>('showSolveTime') ?? true;
			const showWarnings = config.get<boolean>('showWarnings') ?? true;
			const produceModels = config.get<boolean>('produceModels') ?? true;
			const incremental = config.get<boolean>('incremental') ?? true;
			const additionalArgs = config.get<string[]>('additionalArgs') ?? [];

			const runnerArgs: string[] = [];
			if (produceModels) {
				runnerArgs.push('--produce-models');
			}
			if (incremental) {
				runnerArgs.push('--incremental');
			}
			if (additionalArgs && Array.isArray(additionalArgs)) {
				runnerArgs.push(...additionalArgs);
			}

			const startTime = Date.now();

			try {
				const { stdout, stderr } = await runCVC5Code(code, timeout, runnerArgs);
				const endTime = Date.now();
				const solveTime = endTime - startTime;
				const timestamp = new Date().toISOString().replace('T', ' ').split('.')[0];

				if (!panel) {
					panel = vscode.window.createWebviewPanel(
						'cvc5Output',
						'cvc5 Output',
						vscode.ViewColumn.Two,
						{}
					);

					panel.onDidDispose(() => {
						panel = undefined;
					});
				}

				let html = `<html><head><style>
					body { font-family: var(--vscode-editor-font-family, monospace); padding: 12px; line-height: 1.4; }
					pre { margin: 0; white-space: pre-wrap; font-family: inherit; }
					.meta { color: var(--vscode-descriptionForeground); margin-bottom: 14px; font-style: italic; }
					.stdout { color: var(--vscode-editor-foreground); font-size: 14px; margin-bottom: 14px; }
					.stderr-box { background: var(--vscode-textBlockQuote-background); border-left: 4px solid var(--vscode-editorWarning-foreground, #cca700); padding: 10px; margin-top: 14px; border-radius: 2px; }
					.stderr-title { color: var(--vscode-editorWarning-foreground, #cca700); font-weight: bold; margin-bottom: 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; }
					.stderr-content { color: var(--vscode-foreground); font-size: 13px; }
				</style></head><body>`;

				if (showSolveTime) {
					html += `<div class="meta">;; Solver result (re)generated at ${timestamp}</div>`;
					html += `<div class="meta">;; Execution time: ${solveTime}ms</div>`;
					html += `<div class="meta"><pre>;; ---------------------------</pre></div>`;
				}

				if (showWarnings && stderr) {
					html += `<div class="meta">
						<div class="meta">;Diagnostic Warnings & Errors (stderr)</div>
						<div class="meta"><pre>;${escapeHtml(stderr)}</pre></div>
					</div>`;
					html += `<div class="meta"><pre>;; ---------------------------</pre></div>`;
				}

				if (stdout) {
					html += `<div class="stdout"><pre>${escapeHtml(stdout)}</pre></div>`;
				}

				else if (!stdout && stderr) {
					html += `<div class="stdout"><pre>${escapeHtml(stderr)}</pre></div>`;
				}

				html += `</body></html>`;
				panel.webview.html = html;

				return stdout + (stderr && showWarnings ? `\n${stderr}` : '');

			} catch (error) {
				if (!panel) {
					panel = vscode.window.createWebviewPanel(
						'cvc5Output',
						'cvc5 Output',
						vscode.ViewColumn.Two,
						{}
					);

					panel.onDidDispose(() => {
						panel = undefined;
					});
				}
				const errorMessage = error instanceof Error ? error.message : 'Error executing cvc5';
				panel.webview.html = `<html><body><pre>${escapeHtml(errorMessage)}</pre></body></html>`;
				return errorMessage;
			}
		}
	});

	const stopCommand = vscode.commands.registerCommand('cvc5.stop', async () => {
		if (currentProcess) {
			currentProcess.kill('SIGKILL');
			currentProcess = null;
			vscode.window.showInformationMessage('cvc5 execution stopped.', 'OK');
		} else {
			vscode.window.showWarningMessage('Currently there is no cvc5 process running.', 'OK');
		}
	});

	const openSettingsCommand = vscode.commands.registerCommand('cvc5.openSettings', async () => {
		await vscode.commands.executeCommand('workbench.action.openSettings', 'cvc5');
	});

	context.subscriptions.push(runCommand, stopCommand, openSettingsCommand);

	const codeLensProvider = new CVC5CodeLensProvider();
	context.subscriptions.push(
		vscode.languages.registerCodeLensProvider({ scheme: 'file', language: 'smt2' }, codeLensProvider)
	);
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#039;');
}

interface ExecutionResult {
	stdout: string;
	stderr: string;
}

async function runCVC5Code(code: string, timeout: number, args: string[] = []): Promise<ExecutionResult> {
	return new Promise((resolve, reject) => {

		const smtRunnerScript = require.resolve('./smt-runner');

		currentProcess = spawn(process.execPath, [smtRunnerScript, ...args], {
			stdio: ['pipe', 'pipe', 'pipe'],
		});

		let output = '';
		let error = '';

		currentProcess.stdin.write(code);
		currentProcess.stdin.end();

		currentProcess.stdout.on('data', (data) => {
			output += data.toString();
		});

		currentProcess.stderr.on('data', (data) => {
			error += data.toString();
		});

		currentProcess.on('close', (exitCode) => {
			const stdoutTrimmed = output.trim();
			const stderrTrimmed = error.trim();

			if (exitCode === 0 || stdoutTrimmed) {
				resolve({ stdout: stdoutTrimmed, stderr: stderrTrimmed });
			} else {
				reject(new Error(stderrTrimmed || 'Error executing cvc5'));
			}
			currentProcess = null;
		});

		const timer = setTimeout(() => {
			if (currentProcess) {
				currentProcess.kill('SIGKILL');
				reject(new Error('cvc5 execution timed out'));
			}
		}, timeout);

		currentProcess.on('exit', () => {
			clearTimeout(timer);
		});
	});
}

class CVC5CodeLensProvider implements vscode.CodeLensProvider {
	provideCodeLenses(document: vscode.TextDocument, token: vscode.CancellationToken): vscode.CodeLens[] {
		const codeLens: vscode.CodeLens[] = [];
		const topOfDocument = new vscode.Range(0, 0, 0, 0);
		const code = document.getText();
		const currentLine = document.lineAt(vscode.window.activeTextEditor?.selection.active.line ?? 0);
		const currentLineRange = new vscode.Range(currentLine.range.start, currentLine.range.end);

		const runCodeLens = new vscode.CodeLens(topOfDocument, {
			title: '▶ Execute',
			command: 'cvc5.run',
			arguments: [code]
		});

		const stopCodeLens = new vscode.CodeLens(topOfDocument, {
			title: '⏹ Stop',
			command: 'cvc5.stop'
		});
		codeLens.push(runCodeLens, stopCodeLens);

		// Read configuration for showing current line code lens
		const showCurrentLineCodeLens = vscode.workspace.getConfiguration('cvc5').get<boolean>('showCurrentLineCodeLens') ?? true;

		if (showCurrentLineCodeLens && vscode.window.activeTextEditor?.selection.active.line !== 0) {
			const runCodeLensCurrentLine = new vscode.CodeLens(currentLineRange, {
				title: '▶ Execute',
				command: 'cvc5.run',
				arguments: [code]
			});

			const stopCodeLensCurrentLine = new vscode.CodeLens(currentLineRange, {
				title: '⏹ Stop',
				command: 'cvc5.stop'
			});

			codeLens.push(runCodeLensCurrentLine, stopCodeLensCurrentLine);
		}

		return codeLens;
	}
}

export function deactivate() { }
