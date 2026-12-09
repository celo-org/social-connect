# Prints the body of the changelog section whose heading line equals h, up to
# the next "## " heading. Call it with: awk -v h='## <heading>' -f <this file>
#
# The program lives in this file, not in SKILL.md: Claude Code replaces a
# dollar sign followed by a digit in a skill's text with the skill's arguments.
$0 == h { found = 1; next }
/^## / { found = 0 }
found
