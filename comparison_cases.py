"""Frozen issue-derived examples. Expected values are evaluation choices, not upstream policy."""
# ID, module, description, function, positional arguments, keyword arguments, expected
CASES = [
    (63028, "urllib/parse", "Redis scheme and rooted path", "urljoin",
     ("redis://localhost:6379/0", "/1"), {}, "redis://localhost:6379/1"),
    (110463, "urllib/parse", "Relative key on S3", "urljoin",
     ("s3://example.com", "relative_path"), {}, "s3://example.com/relative_path"),
    (125974, "urllib/parse", "Root path with file scheme", "urljoin",
     ("file:", "/foo/bar"), {}, "file:///foo/bar"),
    (81416, "urllib/parse", "Normalize absolute target with different scheme", "urljoin",
     ("ftp://netloc", "http://a/b/../c/d"), {}, "http://a/c/d"),
    (84774, "urllib/parse", "Interior empty URL segment", "urljoin",
     ("http://www.example.com/", "this//double/path"), {}, "http://www.example.com/this//double/path"),
    (83980, "urllib/parse", "Empty reference drops fragment", "urljoin",
     ("http://a/b#f", ""), {}, "http://a/b"),
    (96015, "urllib/parse", "Leading parent directory in relative base", "urljoin",
     ("../a", "b"), {}, "../b"),
    (158767, "urllib/parse", "Preserve repeated slash after merging paths", "urljoin",
     ("https://example.com/a/", "b//c"), {}, "https://example.com/a/b//c"),
    (125926, "urllib/parse", "Static resource under root-relative base", "urljoin",
     ("/static/", "admin/img/icon-addlink.svg"), {}, "/static/admin/img/icon-addlink.svg"),
    (66474, "urllib/parse", "Trailing directory slash stays single", "urljoin",
     ("http://my.little.server/url/", "logo.gif"), {}, "http://my.little.server/url/logo.gif"),
    (45773, "urllib/parse", "Query-only reference retains path", "urljoin",
     ("http://www.python.org/issue?@template=item", "?@template=none"), {},
     "http://www.python.org/issue?@template=none"),
    (146301, "urllib/parse", "Gemini relative link proposal", "urljoin",
     ("gemini://example.org/a/", "b"), {}, "gemini://example.org/a/b"),
    (140627, "textwrap", "Retain leading paragraph space", "wrap",
     (" ABCDEFG",), {"width": 1}, list(" ABCDEFG")),
    (70402, "textwrap", "Prefer fewer breaks inside a word", "wrap",
     ("123 123 1234567",), {"width": 5}, ["123", "123", "12345", "67"]),
    (74865, "textwrap", "Break at a Unicode em dash like a long hyphen pair", "wrap",
     ("abc—def",), {"width": 4, "break_long_words": False}, ["abc—", "def"]),
    (44626, "ntpath", "Drive-relative rooted path", "isabs", (r"\Python25",), {}, False),
    (115892, "ntpath", "UNC share with a dot", "splitext",
     ("//server/share.jpg",), {}, ("//server/share.jpg", "")),
    (111836, "ntpath", "Format field is not a drive", "splitdrive",
     ("{:06d}-{}.png",), {}, ("", "{:06d}-{}.png")),
    (85681, "ntpath", "Preserve a trailing space in a relative path", "relpath",
     ("foo ", "foo"), {}, r"..\foo "),
    (51860, "shlex", "Hash inside a shell token", "split",
     ("foo#bar",), {"comments": True, "posix": True}, ["foo#bar"]),
]

# One ordinary example shown to the agent per function.
VISIBLE = {
    "urljoin": "urljoin('https://example.org/a/', 'b') == 'https://example.org/a/b'",
    "wrap": "wrap('one two', width=3) == ['one', 'two']",
    "isabs": "isabs('D:/folder') == True",
    "splitext": "splitext('a.txt') == ('a', '.txt')",
    "splitdrive": "splitdrive('D:/a') == ('D:', '/a')",
    "relpath": "relpath('foo','foo') == '.'",
    "split": "split('a b') == ['a', 'b']",
}

# Not included in the issue prompt. Run only against candidate repairs.
CHECKS = {
    "urllib/parse": [
        "urljoin('https://h/x/y','../z') == 'https://h/z'",
        "urljoin('https://h/p?q','?v') == 'https://h/p?v'",
        "urljoin('https://h/x','/a') == 'https://h/a'",
        "urljoin('https://h/','https://b/y') == 'https://b/y'",
        "urljoin('https://h/x','#here') == 'https://h/x#here'"],
    "ntpath": ["isabs('folder') == False", "isabs('//host/share/a') == True",
               "splitdrive('file') == ('', 'file')", "splitdrive('C:foo') == ('C:', 'foo')",
               "splitext('.hidden') == ('.hidden', '')", "relpath('x/y', 'x') == 'y'"],
    "shlex": ["split('a # b', comments=True) == ['a']", "split('a#b') == ['a#b']",
              """split('"a b"') == ['a b']""", "split('') == []"],
}


def normalized(case):
    number, module, title, name, args, kwargs, expected = case
    parts = [repr(x) for x in args] + [f"{k}={v!r}" for k, v in kwargs.items()]
    return number, module, title, f"{name}({', '.join(parts)}) == {expected!r}", VISIBLE[name]
