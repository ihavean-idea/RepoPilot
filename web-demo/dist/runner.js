const suite = String.raw`
import ast, itertools, json, sys

def validate(source, original):
    if len(source)>12000 or not source.isascii():
        raise ValueError('Use a short ASCII loop condition.')
    tree=ast.parse(source)
    ref=ast.parse(original)
    guards=[n for n in ast.walk(tree) if isinstance(n,ast.While)]
    if len(guards)!=2:
        raise ValueError('Keep both loops intact.')
    expr=guards[1].test
    guards[1].test=[n for n in ast.walk(ref) if isinstance(n,ast.While)][1].test
    if ast.dump(tree)!=ast.dump(ref):
        raise ValueError('Only the inner loop condition may change.')
    allowed=(ast.BoolOp,ast.Or,ast.And,ast.Compare,ast.Lt,ast.LtE,ast.Gt,ast.GtE,ast.Eq,ast.NotEq,
             ast.BinOp,ast.Add,ast.Sub,ast.UnaryOp,ast.USub,ast.Not,ast.Name,ast.Load,ast.Constant,ast.Subscript,ast.Call)
    nodes=list(ast.walk(expr))
    if len(nodes)>180:
        raise ValueError('Simplify the condition.')
    for n in nodes:
        if type(n) not in allowed:
            raise ValueError('Unsupported operator in loop condition.')
        if isinstance(n,ast.Name) and n.id not in ('i','j','m','n','a','b','abs'):
            raise ValueError('Unknown name in condition.')
        if isinstance(n,ast.Constant) and (type(n.value)!=int or abs(n.value)>10):
            raise ValueError('Only small integer literals are supported.')
        if isinstance(n,ast.Subscript) and not (isinstance(n.value,ast.Name) and n.value.id in ('a','b')):
            raise ValueError('Index only a and b.')
        if isinstance(n,ast.Call) and not (isinstance(n.func,ast.Name) and n.func.id=='abs' and len(n.args)==1 and not n.keywords):
            raise ValueError('Only abs() calls are supported.')
        if isinstance(n,ast.BinOp) and any(isinstance(x,ast.Name) and x.id in ('a','b') for x in (n.left,n.right)):
            raise ValueError('Use indexed values for arithmetic.')
    guards[1].test=expr
    env={'__builtins__':{'abs':abs,'len':len}}
    exec(compile(tree,'_closest.py','exec'),env)
    return env['_find_closest_elements']

def cases():
    yield [9],[1,1,9]
    yield [1],[0,2]
    for k in range(1,6):
        for b in itertools.combinations_with_replacement(range(5),k):
            for a in itertools.combinations_with_replacement(range(5),2):
                yield list(a),list(b)

def verify(source,original):
    try:
        fn=validate(source,original)
    except (ValueError,SyntaxError,RecursionError) as err:
        return {'rejected':str(err)[:160]}
    failed=0
    first=''
    for total,(a,b) in enumerate(cases(),1):
        want=[min(b,key=lambda y:abs(x-y)) for x in a]
        try:
            actual=fn(a,b)
        except Exception as err:
            actual=type(err).__name__
        if actual!=want:
            failed+=1
            if not first:
                first=f'a = {a}, b = {b} returned {actual}, expected {want}.'
    return dict(total=total,failed=failed,first=first,version=sys.version.split()[0])
`;
