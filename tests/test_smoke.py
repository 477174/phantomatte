def test_import_phantomatte():
    import phantomatte

    assert phantomatte is not None


def test_public_facade_importable():
    from phantomatte import BackgroundRemover, ExtractionResult, RasterImage

    assert BackgroundRemover is not None
    assert ExtractionResult is not None
    assert RasterImage is not None


def test_use_case_importable():
    from phantomatte.application.use_cases import ExtractAlphaUseCase

    assert ExtractAlphaUseCase is not None
