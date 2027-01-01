#!/usr/bin/env bash
# Checks the docs: links between pages, headings that links point to, pictures, and
# the container examples. Without ShellCheck, the examples get a syntax check only.
set -euo pipefail
cd "$(dirname "$0")/.."

perl -CSD -Mutf8 -MFile::Basename -MFile::Spec -e '
  my ($bad, %text, %linked) = (0);
  sub text { my $f = shift; $text{$f} //= do { local (@ARGV, $/) = $f; <> } }
  sub anchors {
    my ($body, %seen) = (text(shift));
    $body =~ s/^\s*```.*?^\s*```//gms;
    return map { my $h = lc $_; $h =~ s/[^\w\s-]//g; $h =~ s/\s/-/g; $h => 1 } $body =~ /^#+ +(.+?) *$/gm;
  }
  sub clean { my @p; for (split m{/}, shift) { next if $_ eq "."; if ($_ eq "..") { pop @p } else { push @p, $_ } } join "/", @p }
  my @files = @ARGV;
  for my $file (grep /\.md$/, @files) {
    my $body = text($file);
    $body =~ s/^\s*```.*?^\s*```//gms;
    for my $link ($body =~ /\]\(([^)\s]+)\)/g, $body =~ /(?:src|srcset|href)="([^"]+)"/g) {
      next if $link =~ /^(https?|mailto):/;
      my ($path, $anchor) = split /#/, $link, 2;
      my $target = length $path ? clean(dirname($file) . "/$path") : $file;
      $linked{$target} = 1 if $target ne $file;
      if (!-e $target) { print STDERR "$file: $link does not exist\n"; $bad = 1; next }
      my %known = defined $anchor ? anchors($target) : ();
      if (defined $anchor && !$known{$anchor}) { print STDERR "$file: $link has no such heading\n"; $bad = 1 }
    }
  }
  for (grep m{^doc/}, @files) { if (!$linked{$_}) { print STDERR "$_: no page links to it\n"; $bad = 1 } }
  exit $bad;
' README.md CONTRIBUTING.md SECURITY.md $(find doc -type f | sort)
echo "ok    links, headings, and pictures"

if command -v shellcheck > /dev/null; then
  shellcheck doc/install/examples/*.sh
  echo "ok    examples"
else
  for example in doc/install/examples/*.sh; do sh -n "$example"; done
  echo "ok    examples, syntax only, because ShellCheck is not installed"
fi
