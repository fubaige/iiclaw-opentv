import { parseDshOutputLine } from './dsh-recovery.ts';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

// State belongs to one child. No raw errors, tool payloads or stderr in the result.
export class DshTurn {
  private structured = false;
  private fence = '';
  private plainDiagnostic = false;
  private plainAnswer = '';
  private terminal = false;
  private pending = false;
  private completed = false;
  private toolCompleted = false;
  private lines = 0;
  private blank = false;
  private credential = false;
  private provider = false;
  private stderrTail = '';

  stderr(chunk: string) {
    const diagnostic = this.stderrTail + chunk;
    this.credential ||= /^(?:dsh: )?MISSING_CREDENTIAL(?=[:\s])/m.test(diagnostic);
    this.provider ||= /^(?:dsh: )?\$\.provider missing required value/m.test(diagnostic);
    this.stderrTail = diagnostic.length > 128 ? '…' + diagnostic.slice(-128) : diagnostic;
  }

  line(line: string) {
    this.lines++;
    this.blank = line === '';
    // A default-profile answer can quote protocol events inside Markdown.
    const marker = !this.structured && line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (this.fence || marker) {
      if (!this.fence && marker) this.fence = marker;
      else if (marker && marker.startsWith(this.fence) && line.trim() === marker) this.fence = '';
      const text = line + '\n';
      this.plainAnswer += text;
      return { kind: 'delta' as const, text, snapshot: false };
    }
    const parsed = parseDshOutputLine(line, (type, event) => {
      if (type || event.error !== undefined) {
        if (!this.structured && this.plainDiagnostic) this.pending = true;
        this.structured = true;
      }
      const end = type === 'final' || type === 'done' || type === 'turn.completed' ||
        (type === 'status' && event.phase === 'turn_end');
      const fatal = type === 'fatal' || type === 'turn.failed' || type === 'run.failed';
      if (!end && !fatal && type !== 'error') return;
      const reason = record(event.reason);
      const error = record(reason.error ?? event.error);
      const failed = event.error || event.success === false || event.status === 'failed' || event.status === 'error' ||
        ('reason' in event && reason.kind !== 'completed');
      if (fatal || (end && failed)) this.terminal = true;
      if (type === 'error' || fatal || failed) {
        this.credential ||= (error.code ?? event.code) === 'MISSING_CREDENTIAL';
      } else if (end && !this.terminal && (type !== 'status' || reason.kind === 'completed')) {
        this.completed = true;
        this.pending = false;
        this.credential = false;
      }
    });
    if (parsed.kind === 'error') {
      if (this.structured) {
        this.pending = true;
        if (/^Fatal:/i.test(line.trim())) this.terminal = true;
      } else {
        // Default headless stdout is assistant text. Defer diagnostic-looking
        // lines until a clean exit so a failing CLI cannot stream its errors.
        this.plainDiagnostic = true;
        this.plainAnswer += line + '\n';
      }
    } else if (parsed.kind === 'delta' && !this.structured) this.plainAnswer += parsed.text;
    if (parsed.toolCall?.status === 'completed') this.toolCompleted = true;
    return parsed;
  }

  answer(text: string) {
    return this.plainDiagnostic && !this.structured ? this.plainAnswer : text;
  }

  failure(code: number | null, hasText: boolean, hasTool: boolean) {
    if (this.terminal) return this.credential ? 'missing_credential' : 'terminal_error';
    if (code !== 0 || this.pending || (this.plainDiagnostic && !hasText && !this.completed)) {
      if (this.credential || /^(?:dsh: )?MISSING_CREDENTIAL$/m.test(this.stderrTail)) return 'missing_credential';
      if (this.provider) return 'missing_provider';
      return code !== 0 ? 'nonzero_exit' : 'reported_error';
    }
    // The default headless driver writes outcome.text + LF even for no text.
    if (!hasText && !hasTool && !this.toolCompleted && !this.completed && !(this.lines === 1 && this.blank)) {
      return 'empty_output';
    }
    return undefined;
  }
}
