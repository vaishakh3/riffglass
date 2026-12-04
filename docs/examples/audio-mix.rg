input dialogueWav: Media = mediaFile("media/objects/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.rgmedia")
input musicWav: Media = mediaFile("media/objects/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.rgmedia")

video Mix {
    let dialogue = audioBus("dialogue")
    let music = audioBus("music", gain = 0.3)
    let shot = card("RIFFGLASS", "The first signal", 3s)
    let voiced = shot.narrate(dialogueWav, at = 0s, bus = dialogue).audioAutomation([
        audioKey(0s, gain = 0.4, pan = -0.5),
        audioKey(2s)
    ])
    sequence [voiced.narrate(musicWav, at = 0s, bus = music)]
}

export Mix to "film/mix.mp4" at 24fps
