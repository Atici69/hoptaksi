import numpy as np, wave
SR=44100
def note(freq, dur, amp=1.0, decay=5.0):
    t=np.arange(int(SR*dur))/SR
    # parlak çan / marimba: harmonikler farklı hızda söner
    parts=[(1,1.0,decay),(2,0.55,decay*1.6),(3,0.30,decay*2.2),(4.2,0.18,decay*3.5),(6.8,0.08,decay*5)]
    y=sum(a*np.sin(2*np.pi*freq*m*t)*np.exp(-d*t) for m,a,d in parts)
    # vuruş için kısa kare dalga katmanı (dolgunluk)
    sq=np.sign(np.sin(2*np.pi*freq/2*t))*0.22*np.exp(-14*t)
    att=np.minimum(1,t/0.004)
    return (y+sq)*att*amp
def place(buf, start, sig):
    i=int(start*SR); buf[i:i+len(sig)]+=sig[:max(0,len(buf)-i)]
L=2.0; buf=np.zeros(int(SR*L))
G5,C6,E6,G6,C7,E7=784,1047,1319,1568,2093,2637
# 1) yükselen kahraman arpeji
for k,f in enumerate([G5,C6,E6,G6]): place(buf,0.00+k*0.085,note(f,0.5,0.9,7))
# 2) çift vuruş
place(buf,0.42,note(C7,0.35,1.0,9)); place(buf,0.42,note(E6,0.35,0.5,9))
place(buf,0.56,note(C7,0.35,1.0,9)); place(buf,0.56,note(G6,0.35,0.5,9))
# 3) final akor, hafif titreşimli
t=np.arange(int(SR*1.25))/SR; trem=1+0.18*np.sin(2*np.pi*11*t)
for f,a in [(C7,1.0),(G6,0.7),(E6,0.6),(E7,0.35)]:
    place(buf,0.72,note(f,1.25,a,2.6)*trem)
y=np.tanh(buf*1.8)            # yumuşak sıkıştırma: daha gür duyulur
y=y/np.max(np.abs(y))*0.97
fade=int(SR*0.05); y[-fade:]*=np.linspace(1,0,fade)
pcm=(y*32767).astype('<i2')
with wave.open('hero_zil.wav','wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print('rms dBFS', 20*np.log10(np.sqrt(np.mean(y**2))))
