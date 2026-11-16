Planted lint fixtures. These files are scanned as text by tests/lint/*.test.ts and
are deliberately bad; they are excluded from tsc and never imported or executed.
Each test lists the exact violations it expects, so a clean line that gets
flagged fails the test as surely as a planted violation that is missed.
