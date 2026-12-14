package com.mukuyujuniorschool.portal;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.print.PageRange;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.TextView;
import android.widget.Toast;

public class PdfViewerActivity extends Activity {
    private static final long MAX_PAGE_BITMAP_PIXELS = 6_000_000L;
    private ParcelFileDescriptor fileDescriptor;
    private PdfRenderer renderer;
    private Bitmap currentBitmap;
    private ImageView pageImage;
    private TextView pageLabel;
    private Button previousButton;
    private Button nextButton;
    private Button shareButton;
    private Button printButton;
    private Uri documentUri;
    private int pageIndex;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(getResources().getColor(R.color.school_navy));
        getWindow().setNavigationBarColor(getResources().getColor(R.color.school_navy));
        setContentView(R.layout.activity_pdf_viewer);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarContrastEnforced(false);
            View root = findViewById(R.id.pdf_root);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return insets;
            });
            root.requestApplyInsets();
        }
        pageImage = findViewById(R.id.pdf_page_image);
        pageLabel = findViewById(R.id.pdf_page_label);
        previousButton = findViewById(R.id.pdf_previous);
        nextButton = findViewById(R.id.pdf_next);
        shareButton = findViewById(R.id.pdf_share);
        printButton = findViewById(R.id.pdf_print);
        previousButton.setOnClickListener(v -> showPage(pageIndex - 1));
        nextButton.setOnClickListener(v -> showPage(pageIndex + 1));
        documentUri = getIntent().getData();
        if (documentUri == null) {
            showFailure();
            return;
        }
        try {
            fileDescriptor = getContentResolver().openFileDescriptor(documentUri, "r");
            if (fileDescriptor == null) throw new IllegalStateException("Document cannot be opened");
            renderer = new PdfRenderer(fileDescriptor);
            shareButton.setOnClickListener(v -> shareDocument());
            printButton.setOnClickListener(v -> printDocument());
            showPage(0);
        } catch (Exception exception) {
            showFailure();
        }
    }

    private void showPage(int requestedIndex) {
        if (renderer == null || requestedIndex < 0 || requestedIndex >= renderer.getPageCount()) return;
        pageIndex = requestedIndex;
        PdfRenderer.Page page = null;
        try {
            page = renderer.openPage(pageIndex);
            int availableWidth = Math.max(320, getResources().getDisplayMetrics().widthPixels - 24);
            float scale = Math.min(2.0f, (float) availableWidth / page.getWidth());
            double sourcePixels = (double) page.getWidth() * page.getHeight();
            double renderedPixels = sourcePixels * scale * scale;
            if (renderedPixels > MAX_PAGE_BITMAP_PIXELS) {
                scale *= (float) Math.sqrt(MAX_PAGE_BITMAP_PIXELS / renderedPixels);
            }
            int width = Math.max(1, Math.round(page.getWidth() * scale));
            int height = Math.max(1, Math.round(page.getHeight() * scale));
            Bitmap nextBitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            nextBitmap.eraseColor(Color.WHITE);
            page.render(nextBitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
            if (currentBitmap != null && !currentBitmap.isRecycled()) currentBitmap.recycle();
            currentBitmap = nextBitmap;
            pageImage.setImageBitmap(currentBitmap);
            pageLabel.setText("Page " + (pageIndex + 1) + " of " + renderer.getPageCount());
            previousButton.setEnabled(pageIndex > 0);
            nextButton.setEnabled(pageIndex + 1 < renderer.getPageCount());
        } catch (Exception exception) {
            Toast.makeText(this, "This PDF page could not be displayed.", Toast.LENGTH_LONG).show();
        } finally {
            if (page != null) page.close();
        }
    }

    private void showFailure() {
        Toast.makeText(this, "This PDF could not be opened. Try another PDF viewer.", Toast.LENGTH_LONG).show();
        finish();
    }

    private void shareDocument() {
        if (documentUri == null) return;
        Intent share = new Intent(Intent.ACTION_SEND).setType("application/pdf");
        share.putExtra(Intent.EXTRA_STREAM, documentUri);
        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        share.setClipData(ClipData.newRawUri("Mukuyu report PDF", documentUri));
        try { startActivity(Intent.createChooser(share, "Share report PDF")); }
        catch (Exception ignored) { Toast.makeText(this, "No app is available to share this PDF.", Toast.LENGTH_LONG).show(); }
    }

    private void printDocument() {
        if (documentUri == null || Build.VERSION.SDK_INT < 19) {
            Toast.makeText(this, "Printing is not available on this Android version.", Toast.LENGTH_LONG).show();
            return;
        }
        PrintManager printManager = (PrintManager) getSystemService(PRINT_SERVICE);
        if (printManager == null) return;
        printManager.print("Mukuyu report", new PdfPrintAdapter(documentUri), new PrintAttributes.Builder()
            .setMediaSize(PrintAttributes.MediaSize.NA_LETTER)
            .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
            .build());
    }

    private final class PdfPrintAdapter extends PrintDocumentAdapter {
        private final Uri uri;
        private PdfPrintAdapter(Uri uri) { this.uri = uri; }

        @Override public void onLayout(PrintAttributes oldAttributes, PrintAttributes newAttributes,
                                       android.os.CancellationSignal cancellationSignal, LayoutResultCallback callback,
                                       android.os.Bundle extras) {
            if (cancellationSignal.isCanceled()) { callback.onLayoutCancelled(); return; }
            callback.onLayoutFinished(new PrintDocumentInfo.Builder("mukuyu-report.pdf")
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build(), true);
        }

        @Override public void onWrite(PageRange[] pages, android.os.ParcelFileDescriptor destination,
                                      android.os.CancellationSignal cancellationSignal, WriteResultCallback callback) {
            try (java.io.InputStream input = getContentResolver().openInputStream(uri);
                 java.io.FileOutputStream output = new java.io.FileOutputStream(destination.getFileDescriptor())) {
                if (input == null) throw new java.io.IOException("PDF source is unavailable");
                byte[] buffer = new byte[8192]; int read;
                while (!cancellationSignal.isCanceled() && (read = input.read(buffer)) != -1) output.write(buffer, 0, read);
                if (cancellationSignal.isCanceled()) callback.onWriteCancelled(); else callback.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
            } catch (Exception error) { callback.onWriteFailed(error.getMessage()); }
        }
    }

    @Override
    protected void onDestroy() {
        if (currentBitmap != null && !currentBitmap.isRecycled()) currentBitmap.recycle();
        if (renderer != null) renderer.close();
        if (fileDescriptor != null) {
            try { fileDescriptor.close(); } catch (Exception ignored) { }
        }
        super.onDestroy();
    }
}
