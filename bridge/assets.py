"""Draw the application icon and an original botanical engraving for the library."""
from pathlib import Path
from PIL import Image, ImageDraw
import random,math
web=Path(__file__).parent/'web'
icon=Image.new("RGBA",(512,512))
d=ImageDraw.Draw(icon)
d.rounded_rectangle((0,0,511,511),radius=145,fill='#195743')
def q(a,b,c,t):
    return tuple((1-t)**2*aa+2*t*(1-t)*bb+t**2*cc for aa,bb,cc in zip(a,b,c))
pts=[q((96,394),(34,125),(418,80),i/200) for i in range(201)]+[q((418,80),(398,443),(96,394),i/200) for i in range(201)]
d.polygon(pts,fill='#eaf7da')
d.polygon([(83,382),(369,144),(124,420)],fill='#195743')
d.polygon([(180,300),(243,179),(213,300)],fill='#195743')
d.polygon([(200,311),(350,252),(208,333)],fill='#195743')
icon.save(web/'vein.ico',sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
S=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 184" fill="none">']
def add(v):S.append(v)
def pair(a):return '%.1f %.1f'%a
def path(s,w,op=1,color="#396c53",fill="none"):
    add(f'<path d="{s}" stroke="{color}" stroke-width="{w}" opacity="{op:.2f}" fill="{fill}" stroke-linecap="round"/>')
def point(A,B,C,t,shift=0):
    x,y=q(A,B,C,t)
    dx=2*(B[0]-A[0])*(1-t)+2*(C[0]-B[0])*t
    dy=2*(B[1]-A[1])*(1-t)+2*(C[1]-B[1])*t
    l=math.hypot(dx,dy)
    return (x-dy/l*shift,y+dx/l*shift)
def blade(a,b,c,width,n,op,fill="#c1d7bb"):
    def vein(x,t):return point(a,b,c,t,x*width*(.1*(1-t)+math.sin(t*math.pi)**.83)*(1.25-.7*t))
    rim=[vein(1,t/36) for t in range(37)]+[vein(-1,t/36) for t in reversed(range(37))]
    path('M'+' '.join(map(pair,rim))+'Z',.85,op,fill=fill)
    for j in range(-n+1,n):
        path('M'+' '.join(pair(vein(j/n,t/24)) for t in range(25)),1 if not j else .48,op*(1 if j>0 else .6))
rng=random.Random(9)
def spike(x,y,angle,w,op):
    add(f'<g transform="translate({x:.1f} {y:.1f}) rotate({angle:.1f}) scale({w:.2f})">')
    path("M0 0Q-5 -9 .4 -18Q5.5 -8 0 0Z",.8,op,fill="#dce8c9")
    path("M0 0Q-2 -8 .4 -18L1 -28M1 -2Q3 -8 .4 -18",.55,op)
    add("</g>")
def head(a,b,c,density,op):
    path("M"+pair(a)+"Q"+pair(b)+" "+pair(c),1.5,op)
    for j in range(density):
        t=.25+.74*j/density
        side=(-1)**j
        start=point(a,b,c,t)
        end=point(a,b,c,t+.14,side*(13+29*(1-t))*rng.uniform(.75,1.5))
        mid=point(a,b,c,t+.1,side*(8+13*(1-t)))
        path("M"+pair(start)+"Q"+pair(mid)+" "+pair(end),.8,op)
        for u in [.4,.71,1]:
            p=point(start,mid,end,u,side*rng.uniform(-3,4))
            r=point(start,mid,end,u-.15)
            angle=math.degrees(math.atan2(p[1]-r[1],p[0]-r[0]))+90
            spike(*p,angle,rng.uniform(.6,.92),op)
add('<circle cx="418" cy="82" r="122" fill="#f9f8dc" opacity=".55"/>')
for x,y,r in [(418,82,134),(418,82,141),(418,82,173)]:
    add(f'<circle cx="{x}" cy="{y}" r="{r}" stroke="#689279" stroke-width="0.7" opacity=".28" stroke-dasharray="2 4"/>')
blade((460,218),(368,50),(65,88),14,12,.32)
blade((355,219),(300,4),(177,-2),10,8,.45)
blade((418,208),(470,13),(641,20),16,13,.46)
blade((465,215),(555,55),(660,95),13,11,.51)
head((390,224),(421,7),(232,31),15,.76)
head((502,205),(475,28),(376,-17),13,.55)
blade((440,213),(325,71),(116,152),18,16,.84,"#bdd4b6")
blade((469,230),(424,45),(620,-36),23,18,.82)
blade((494,219),(550,108),(633,112),8,6,.65)
head((442,220),(383,43),(213,96),14,.92)
add('</svg>')
(web/'herb.svg').write_text(''.join(S),encoding='utf8')