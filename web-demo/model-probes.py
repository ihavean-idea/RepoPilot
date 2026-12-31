"""Additional inputs for review only. Never imported by a repair runner.

Each scenario yields observations from a new copy of the reduced module.
Compare returned types and values or exception classes, not error messages.
"""
from types import ModuleType, SimpleNamespace
from itertools import product


def observe(fn, *args):
    try:
        value = fn(*args)
    except Exception as error:
        return ('raised', type(error).__name__)
    return ('returned', type(value).__name__, repr(value))


def observations(issue, src):
    m = ModuleType('subject')
    exec(src, vars(m))

    def grid(fn, *axes):
        for args in product(*axes):
            yield observe(fn, *args)

    if issue == 117566:
        for a in ('126.0.0.1', '127.0.0.0', '127.255.255.255', '128.0.0.0', '0.0.0.1'):
            yield observe(m.loopback, '::ffff:' + a)
        yield from grid(m.loopback, ['::', '::1', '::2', '::ffff:7f00:2', '2001:db8::1'])
    elif issue == 110196:
        yield from grid(m.duplicate, ['fe80::a%zone9', '::%1', 'fe80::1%lo0', '::ffff:192.0.2.1', '::'])
    elif issue == 119189:
        yield from grid(pow, [m.Ratio(1, 5), m.Ratio(7, 4)], [m.Symbol(), 0, -2, .5, 2j])
    elif issue == 102840:
        yield from grid(m.modulo, [m.Fraction(2, 7), m.Fraction(-9, 2)], [2+3j, -1j, .25, 3, 0, 'x'])
    elif issue == 80486:
        yield from grid(m.format_path, ['', 'F:\\'], [[], ['z:log', 'leaf'], ['a:'], ['ab:d'], ['one','z:data']])
    elif issue == 106330:
        yield from grid(m.component_matches, ['', '.', './', 'a/b', 'notes', '.dot'], ['.+', '.*', r'\.', '[^/]+'])
    elif issue == 114610:
        yield from grid(m.rename, ['a.tar.bz2', '/d/main.py', '.env', 'q'], ['', 'v2', '.x', 'a/b'])
    elif issue == 110488:
        yield from grid(m.replace_name, [['a'], ['x','y','z']], ['.', '', '..', '.ok', 'x.y', 'a/b'])
    elif issue == 105002:
        yield from grid(m.relative, ['z/k', 'a/x', '/x'], ['..', '../x', 'q/..', 'a', 'a/z', '.', '/z'])
    elif issue == 78079:
        yield from grid(m.normalize_root, ['//./nul', '//?/C:', '//?/unc/s/share', '//server/stuff', 'D:', '//server'], ['', '/'])
    elif issue == 93156:
        yield from grid(m.parent, ['/', '/dir', '/one/two', '/a/b/c/d'], range(-6, 6))
    elif issue == 114709:
        for paths in [[], ['a/b', 'a/c'], ['/d', '/d/e'], ['a','/b'], [b'a/b', b'a/c']]:
            yield observe(m.common, iter(paths))
            yield observe(m.common, paths)
        yield observe(m.common, None)
    elif issue == 103220:
        yield from grid(m.join, ['D:', '\\\\host\\', '\\\\s\\share', '//s/', ''], ['', '\\'], ['doc', ''])
    elif issue == 161966:
        yield from grid(m.read_text, ['\tfoo]', '  ', ']', 'xyz', '', 'a\tb', 'abc]more'])
    elif issue == 145831:
        yield from grid(m.decode, ['', 'x', 'one\ntwo', 'a\n', '\na', 'a\r\n\r\nb'], ['\r\n', '\n', '\r'])
    elif issue == 134151:
        yield from grid(m.assemble, [[], [(2,'c'),(None,'a'),(1,'b')], [(None,'bad'),(0,'ok')], [(1,'a')]])
    elif issue == 135307:
        yield from grid(m.fits, [[], ['x'], ['abc','def'], ['a'*513]], [None,0,1,2,3,512,513])
    elif issue == 117313:
        yield from grid(m.header_lines, ['', 'a\n', 'x\vy', 'a\u2028b', 'a\u2029b', 'X\r\nY\rZ', 'a\fb'])
    elif issue == 80361:
        yield from grid(m.decode, ["text/plain; charset*=UTF-8''latin-1", "text/plain; charset*=ascii''utf-8",
                                  "text/plain; charset=iso-8859-1", "text/plain"], [b'\xc3\xa9', b'\xe9', b''])
    elif issue == 61448:
        yield from grid(m.format_args, [[], ['a'], ['a','b'], ['b','c']], [{}, {'a':0}, {'a':'<deleted>','b':False}])
    elif issue == 112006:
        for obj in [m.Wrapper, m.Wrapper(), type, object, SimpleNamespace(__wrapped__=m.Wrapper)]:
            yield observe(m.unwrap, obj)
    elif issue == 120200:
        for obj in [m, m.mark(SimpleNamespace()), SimpleNamespace(_is_coroutine_marker=True), m.mark, object]:
            yield observe(m.marked, obj)
    elif issue == 118404:
        yield from grid(m.is_builtin, [m.Callable(), m.Callable, type, object, sum, len, str, lambda:None])
    elif issue == 120381:
        for mask in range(8):
            names = ('__get__','__set__','__delete__')
            attrs = {name:lambda *args: None for i,name in enumerate(names) if mask & (1 << i)}
            yield observe(m.method_descriptor, type('Example', (), attrs)())
    elif issue == 92062:
        yield from grid(m.parameter, ['while','lambda','if','class','return','None','match','ok','4x','naïve',''], [True,False])
    elif issue == 96073:
        yield from grid(m.format_annotation, ['typing.Set[typing.Any]', 'nottyping.X', 'pkg.typing.A',
                                            'typing.List[typing.Other[xtyping.Y]]', 'typing.typing.Str', 'int'])
    elif issue == 103925:
        yield from grid(m.sniff, [a+'1'+d+'"x,y"'+end for a in ('','head\n') for d in (',',';','|') for end in ('','\n','\r','\r\n')]+['a,b'])
    elif issue == 105497:
        yield from grid(m.invert, range(256), range(256))
    elif issue == 130285:
        for pop,counts in [([],[]), (['x'],[0]), (['x','y'],[2,1]), (['x'],[-1]), (['x'],[])]:
            for k in range(4):
                yield observe(m.sample,pop,k,counts)
    elif issue == 149221:
        yield from grid(m.successes, [1,3,9], [0.0,.25,.5], [[0,0,.75,.5], [.9,.75,.6], [0.0], []])
    elif issue == 162028:
        for prefix in ['', 'a', 'abcdef', 'äb']:
            for ch in ('q','a','t','n','/','u','"',' '):
                yield observe(m.location, '"' + prefix + '\\' + ch + '"')
    elif issue == 131884:
        yield from grid(m.encode, [{}, {b'x':3, b'y':True}, {'a':0, b'b':1}, {b'b':1, 'x':[1]}, {'x':1,'y':2}], [0,1,4])
    elif issue == 138697:
        yield from grid(m.destination, [['-q','-quality'], ['-z','-zoom-level','--level'], ['-a','-b'], ['-a','-ab','-abc'], ['--x','-extra']])
    elif issue == 61181:
        yield from grid(m.valid, ['abcd','', ['ab','d'], ('bc','a'), None], ['','a','ab','bc','d','x'])
    elif issue == 124321:
        yield from grid(m.negative, ['-.01','-.5_000','-4_2','-1_','-1__0','-.','-1.2','+.5','-._2','-0','-X','-1.'])
    elif issue == 80259:
        yield from grid(m.default, [m.SUPPRESS,'9','x',False,0,None], [int,str,float])
    elif issue == 109475:
        yield from grid(m.values, [[],['-q']], ['*','?','PARSER','REMAINDER'], [['--','--'], ['s','--'],['--'],['x']])
    elif issue == 80448:
        yield from grid(m.next_option, ['-a','--abc'], ['','x','yz'], [0,1])
    elif issue == 145546:
        seqs = [[], [1], [1,1], [1,2,2], [1,1,2,3,3], [2,4,4]]
        yield from grid(m.difference, seqs, seqs)
    elif issue == 144050:
        yield from grid(m.kind, range(0o200000))
    elif issue == 152692:
        yield from grid(m.display, [list, dict.fromkeys, (1).bit_length, set().add, str.lower, b''.split, print, m.display])
    elif issue == 86165:
        yield from grid(m.offset, [(), m.datetime(2023,3,2).timetuple(), SimpleNamespace(tm_gmtoff=None),
                                   SimpleNamespace(tm_gmtoff=-3600), SimpleNamespace(tm_gmtoff=0)], [0, 1800, -7200])
    elif issue == 116764:
        yield from grid(m.parse, [None, 0, [], {}, b'', False, b'q=1', memoryview(b'x=1'), 'x=2&y=4', 4, [65]])
    elif issue == 131045:
        for n in range(12):
            yield observe(m.contains,m.Color,n)
    else:
        raise ValueError('missing probe')


def followup(issue, src):
    """Post-hoc checks for helper APIs and value-vs-identity edge cases."""
    m = ModuleType('subject')
    exec(src, vars(m))
    if issue == 162028:
        # Also call the lower-level decoder, bypassing the location wrapper.
        for prefix in ['', 'two', 'longer']:
            text = '"' + prefix + '\\x"'
            try:
                yield ('returned', m.read_escape(text, len(prefix)+2))
            except m.JSONDecodeError as error:
                yield ('error offset', error.pos)
    elif issue == 80259:
        # A user-supplied string can be equal to the sentinel without being it.
        equivalent = m.SUPPRESS.encode().decode()
        assert equivalent == m.SUPPRESS and equivalent is not m.SUPPRESS
        yield observe(m.default, equivalent, str.lower)
        yield observe(m.default, equivalent, int)
